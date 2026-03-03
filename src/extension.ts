import * as vscode from 'vscode';
import { parseCFunctions, parseExistingDeclarations, CFunction } from './parser';
import * as path from 'path';
import * as fs from 'fs';

export function activate(context: vscode.ExtensionContext) {
    console.log('C Declaration Sync extension is now active!');

    // 注册命令
    const disposable = vscode.commands.registerCommand(
        'cDeclSync.syncDeclarations',
        async (uri: vscode.Uri) => {
            await syncDeclarations();
        }
    );

    context.subscriptions.push(disposable);
}

/**
 * 主要功能：同步函数声明
 */
async function syncDeclarations(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    
    if (!editor) {
        vscode.window.showErrorMessage('没有打开的编辑器');
        return;
    }

    const document = editor.document;
    
    // 检查是否是C文件
    if (document.languageId !== 'c' || !document.fileName.endsWith('.c')) {
        vscode.window.showErrorMessage('请在.c文件中使用此功能');
        return;
    }

    // 解析当前C文件，获取非static函数
    const content = document.getText();
    const functions = parseCFunctions(content);

    if (functions.length === 0) {
        vscode.window.showInformationMessage('没有找到需要同步的非static函数');
        return;
    }

    // 获取对应的.h文件路径
    const cFilePath = document.fileName;
    const hFileName = path.basename(cFilePath).replace(/\.c$/, '.h');
    const sameDirHPath = cFilePath.replace(/\.c$/, '.h');
    const workspaceFolder = vscode.workspace.getWorkspaceFolder(document.uri);

    // 检查.h文件是否存在
    let targetHFile: string | undefined;
    
    // 1. 先在同目录查找
    if (fs.existsSync(sameDirHPath)) {
        targetHFile = sameDirHPath;
    } 
    // 2. 在项目目录中搜索同名.h文件
    else if (workspaceFolder) {
        const foundHFiles = await findHeaderInWorkspace(hFileName, workspaceFolder.uri.fsPath);
        
        if (foundHFiles.length === 1) {
            // 只找到一个，直接使用
            targetHFile = foundHFiles[0];
        } else if (foundHFiles.length > 1) {
            // 找到多个，让用户选择
            const items = foundHFiles.map(f => ({
                label: path.basename(f),
                description: path.relative(workspaceFolder.uri.fsPath, f),
                value: f
            }));
            
            const selected = await vscode.window.showQuickPick(items, {
                placeHolder: `找到多个 ${hFileName}，请选择目标文件`
            });
            
            if (selected) {
                targetHFile = selected.value;
            } else {
                return;
            }
        }
    }
    
    // 3. 如果还没找到，询问用户
    if (!targetHFile) {
        const choice = await vscode.window.showQuickPick(
            [
                { label: `创建同名头文件: ${hFileName}`, value: 'create' },
                { label: '选择现有的.h文件...', value: 'select' },
                { label: '取消', value: 'cancel' }
            ],
            {
                placeHolder: `未找到同名头文件 ${hFileName}，请选择操作`
            }
        );

        if (!choice || choice.value === 'cancel') {
            return;
        }

        if (choice.value === 'create') {
            // 创建新的.h文件（在.c文件同目录）
            await createHeaderFile(sameDirHPath, path.basename(cFilePath));
            targetHFile = sameDirHPath;
        } else {
            // 选择现有.h文件
            const files = await vscode.window.showOpenDialog({
                defaultUri: workspaceFolder?.uri,
                filters: { 'Header Files': ['h'] },
                canSelectMany: false,
                openLabel: '选择头文件'
            });

            if (files && files.length > 0) {
                targetHFile = files[0].fsPath;
            } else {
                return;
            }
        }
    }

    if (!targetHFile) {
        return;
    }

    // 读取.h文件内容
    let hContent = '';
    if (fs.existsSync(targetHFile)) {
        hContent = fs.readFileSync(targetHFile, 'utf-8');
    }

    // 获取已有的函数声明
    const existingDecls = parseExistingDeclarations(hContent);

    // 过滤出需要添加的声明
    const newFunctions = functions.filter(f => !existingDecls.has(f.name));

    if (newFunctions.length === 0) {
        vscode.window.showInformationMessage('所有函数声明已存在于头文件中');
        return;
    }

    // 生成新声明
    const newDeclarations = newFunctions.map(f => f.declaration);
    
    // 智能定位插入位置并插入声明
    const updatedContent = insertDeclarationsSmart(hContent, newDeclarations);
    
    // 写入更新后的内容
    fs.writeFileSync(targetHFile, updatedContent, 'utf-8');
    
    showResult(newFunctions, targetHFile);
}

/**
 * 创建新的.h文件
 */
async function createHeaderFile(filePath: string, sourceFileName: string): Promise<void> {
    const guardName = path.basename(filePath)
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '_');

    const content = `/**
 * @file ${path.basename(filePath)}
 * @brief Header file for ${sourceFileName}
 */

#ifndef ${guardName}
#define ${guardName}



#endif /* ${guardName} */
`;

    fs.writeFileSync(filePath, content, 'utf-8');
    
    // 在VSCode中打开新创建的文件
    const doc = await vscode.workspace.openTextDocument(filePath);
    await vscode.window.showTextDocument(doc);
}

/**
 * 智能定位并插入函数声明
 * 策略：
 * 1. 查找现有函数声明区域，追加到最后一个声明后面
 * 2. 如果没有现有声明，查找标记注释（如 "Function Declarations"）
 * 3. 在 #include 和数据结构定义之后插入
 */
function insertDeclarationsSmart(content: string, declarations: string[]): string {
    const lines = content.split('\n');
    
    // 生成要插入的声明文本
    const declText = declarations.map(d => d + '\n').join('');
    
    // 策略1：查找现有函数声明区域
    const lastDeclIndex = findLastDeclarationIndex(lines);
    if (lastDeclIndex !== -1) {
        // 在最后一个声明后插入
        const insertIndex = lastDeclIndex + 1;
        lines.splice(insertIndex, 0, '', ...declText.trimEnd().split('\n'));
        return lines.join('\n');
    }
    
    // 策略2：查找标记注释
    const markerIndex = findDeclarationMarker(lines);
    if (markerIndex !== -1) {
        // 在标记后插入
        const insertIndex = markerIndex + 1;
        lines.splice(insertIndex, 0, ...declText.trimEnd().split('\n'), '');
        return lines.join('\n');
    }
    
    // 策略3：在 #include 和数据结构定义之后插入
    const insertPos = findInsertAfterIncludesAndStructs(lines);
    
    if (insertPos !== -1) {
        // 添加标记注释和声明
        const insertLines = [
            '',
            '/* Function Declarations */',
            '',
            ...declText.trimEnd().split('\n'),
            ''
        ];
        
        lines.splice(insertPos, 0, ...insertLines);
        return lines.join('\n');
    }
    
    // 策略4：在 #endif 之前插入
    const endifIndex = findEndifIndex(lines);
    if (endifIndex !== -1) {
        const insertLines = [
            '',
            '/* Function Declarations */',
            '',
            ...declText.trimEnd().split('\n'),
            ''
        ];
        lines.splice(endifIndex, 0, ...insertLines);
        return lines.join('\n');
    }
    
    // 最后兜底：直接追加到文件末尾
    return content + '\n\n/* Function Declarations */\n\n' + declText;
}

/**
 * 查找 #include 和数据结构定义之后的插入位置
 */
function findInsertAfterIncludesAndStructs(lines: string[]): number {
    let lastIncludeIndex = -1;
    let lastStructEndIndex = -1;
    let lastTypedefEndIndex = -1;
    let defineIndex = -1;
    
    let i = 0;
    while (i < lines.length) {
        const trimmed = lines[i].trim();
        
        // 记录 #define 位置
        if (trimmed.startsWith('#define') && defineIndex === -1) {
            defineIndex = i;
        }
        
        // 记录最后一个 #include
        if (trimmed.startsWith('#include')) {
            lastIncludeIndex = i;
        }
        
        // 跳过多行注释
        if (trimmed.startsWith('/*') && !trimmed.includes('*/')) {
            while (i < lines.length && !lines[i].includes('*/')) {
                i++;
            }
            i++;
            continue;
        }
        
        // 查找 struct/enum/union 块的结束位置
        if (/^(typedef\s+)?(struct|enum|union)\b/.test(trimmed)) {
            let braceCount = 0;
            let foundBrace = false;
            const startLine = i;
            
            while (i < lines.length) {
                for (const ch of lines[i]) {
                    if (ch === '{') {
                        braceCount++;
                        foundBrace = true;
                    } else if (ch === '}') {
                        braceCount--;
                    }
                }
                
                if (foundBrace && braceCount === 0) {
                    // 检查是否有分号或标识符
                    if (lines[i].includes(';') || /}\s*\w*\s*;?\s*$/.test(lines[i])) {
                        lastStructEndIndex = i;
                    }
                    break;
                }
                i++;
            }
        }
        
        // 查找 typedef 的结束（非 struct/enum/union 类型）
        if (trimmed.startsWith('typedef') && 
            !/typedef\s+(struct|enum|union)\b/.test(trimmed)) {
            // 找到分号结束
            while (i < lines.length && !lines[i].includes(';')) {
                i++;
            }
            if (i < lines.length) {
                lastTypedefEndIndex = i;
            }
        }
        
        i++;
    }
    
    // 确定最终插入位置：取最后一个有效位置
    let insertPos = -1;
    
    if (lastStructEndIndex > insertPos) {
        insertPos = lastStructEndIndex;
    }
    if (lastTypedefEndIndex > insertPos) {
        insertPos = lastTypedefEndIndex;
    }
    if (lastIncludeIndex > insertPos) {
        insertPos = lastIncludeIndex;
    }
    
    // 如果都没找到，在 #define 之后插入
    if (insertPos === -1 && defineIndex !== -1) {
        insertPos = defineIndex;
    }
    
    // 返回插入位置（下一行）
    if (insertPos !== -1) {
        // 找到下一个非空行之后的位置
        let nextPos = insertPos + 1;
        while (nextPos < lines.length && lines[nextPos].trim() === '') {
            nextPos++;
        }
        return nextPos;
    }
    
    return -1;
}

/**
 * 查找最后一个函数声明的行号
 */
function findLastDeclarationIndex(lines: string[]): number {
    let lastIndex = -1;
    let inMultiLineComment = false;
    
    for (let i = 0; i < lines.length; i++) {
        const trimmed = lines[i].trim();
        
        // 处理多行注释
        if (inMultiLineComment) {
            if (trimmed.includes('*/')) {
                inMultiLineComment = false;
            }
            continue;
        }
        
        if (trimmed.startsWith('/*') && !trimmed.includes('*/')) {
            inMultiLineComment = true;
            continue;
        }
        
        // 跳过单行注释、预处理指令和空行
        if (trimmed.startsWith('//') || 
            trimmed.startsWith('#') ||
            trimmed === '') {
            continue;
        }
        
        // 匹配函数声明: 返回类型 函数名(参数);
        if (trimmed.endsWith(';') && 
            trimmed.includes('(') && 
            trimmed.includes(')')) {
            
            const parenIdx = trimmed.indexOf('(');
            const beforeParen = trimmed.substring(0, parenIdx).trim();
            const parts = beforeParen.split(/\s+/);
            
            // 至少有返回类型和函数名两部分
            if (parts.length >= 2) {
                // 验证函数名是否有效
                const funcName = parts[parts.length - 1];
                if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(funcName)) {
                    lastIndex = i;
                }
            }
        }
    }
    
    return lastIndex;
}

/**
 * 查找声明区域标记注释
 */
function findDeclarationMarker(lines: string[]): number {
    const markers = [
        /function\s*declarations?/i,
        /函数声明/i,
        /public\s*functions?/i,
        /API\s*declarations?/i,
        /public\s*API/i
    ];
    
    let inMultiLineComment = false;
    let commentStartLine = -1;
    
    for (let i = 0; i < lines.length; i++) {
        const trimmed = lines[i].trim();
        
        // 处理多行注释
        if (inMultiLineComment) {
            for (const marker of markers) {
                if (marker.test(trimmed)) {
                    return i;
                }
            }
            if (trimmed.includes('*/')) {
                inMultiLineComment = false;
            }
            continue;
        }
        
        if (trimmed.startsWith('/*') && !trimmed.includes('*/')) {
            inMultiLineComment = true;
            commentStartLine = i;
            // 检查注释开始行是否包含标记
            for (const marker of markers) {
                if (marker.test(trimmed)) {
                    // 找到注释结束
                    for (let j = i; j < lines.length; j++) {
                        if (lines[j].includes('*/')) {
                            return j;
                        }
                    }
                    return i;
                }
            }
            continue;
        }
        
        // 单行注释
        if (trimmed.startsWith('//') || (trimmed.startsWith('/*') && trimmed.includes('*/'))) {
            for (const marker of markers) {
                if (marker.test(trimmed)) {
                    return i;
                }
            }
        }
    }
    
    return -1;
}

/**
 * 查找 #endif 的行号
 */
function findEndifIndex(lines: string[]): number {
    for (let i = lines.length - 1; i >= 0; i--) {
        if (lines[i].trim().startsWith('#endif')) {
            return i;
        }
    }
    return -1;
}

/**
 * 显示结果
 */
function showResult(functions: CFunction[], hFilePath: string): void {
    const message = `已同步 ${functions.length} 个函数声明到 ${path.basename(hFilePath)}`;
    vscode.window.showInformationMessage(message, '打开头文件').then(choice => {
        if (choice === '打开头文件') {
            vscode.workspace.openTextDocument(hFilePath).then(doc => {
                vscode.window.showTextDocument(doc);
            });
        }
    });
}

/**
 * 在项目目录中搜索同名.h文件
 * @param hFileName 头文件名（如 md_crc.h）
 * @param workspacePath 项目目录路径
 * @returns 找到的.h文件路径列表
 */
async function findHeaderInWorkspace(hFileName: string, workspacePath: string): Promise<string[]> {
    const results: string[] = [];
    
    // 递归搜索项目目录
    async function searchDir(dir: string): Promise<void> {
        if (!fs.existsSync(dir)) {
            return;
        }
        
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        
        for (const entry of entries) {
            const fullPath = path.join(dir, entry.name);
            
            // 跳过常见的忽略目录
            if (entry.isDirectory()) {
                const ignoreDirs = ['node_modules', '.git', 'dist', 'build', 'out', 'bin', 'obj', '.vscode'];
                if (!ignoreDirs.includes(entry.name)) {
                    await searchDir(fullPath);
                }
            } else if (entry.isFile() && entry.name === hFileName) {
                results.push(fullPath);
            }
        }
    }
    
    await searchDir(workspacePath);
    return results;
}

export function deactivate() {}
