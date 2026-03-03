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
    
    // 选择插入位置
    const insertChoice = await vscode.window.showQuickPick(
        [
            { label: '追加到文件末尾', value: 'append' },
            { label: '插入到指定位置', value: 'insert' }
        ],
        { placeHolder: '选择声明插入位置' }
    );

    if (!insertChoice) {
        return;
    }

    let updatedContent: string;
    
    if (insertChoice.value === 'append') {
        // 追加到文件末尾(在#endif之前)
        updatedContent = appendDeclarations(hContent, newDeclarations);
    } else {
        // 打开.h文件让用户选择位置
        const hDoc = await vscode.workspace.openTextDocument(targetHFile);
        const hEditor = await vscode.window.showTextDocument(hDoc);
        
        const position = hEditor.selection.active;
        const edit = new vscode.WorkspaceEdit();
        
        const insertText = newDeclarations.map(d => d + '\n').join('');
        edit.insert(vscode.Uri.file(targetHFile), position, insertText);
        
        await vscode.workspace.applyEdit(edit);
        await hDoc.save();
        
        showResult(newFunctions, targetHFile);
        return;
    }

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
 * 将声明追加到.h文件末尾
 */
function appendDeclarations(content: string, declarations: string[]): string {
    const lines = content.split('\n');
    
    // 查找 #endif 的位置
    let endifIndex = -1;
    for (let i = lines.length - 1; i >= 0; i--) {
        if (lines[i].trim().startsWith('#endif')) {
            endifIndex = i;
            break;
        }
    }

    // 生成要插入的声明文本
    const declText = '\n/* Function Declarations */\n' + 
        declarations.map(d => d + '\n').join('') + '\n';

    if (endifIndex !== -1) {
        // 在 #endif 之前插入
        lines.splice(endifIndex, 0, declText.trimEnd());
        return lines.join('\n');
    } else {
        // 没有找到 #endif，直接追加
        return content + '\n' + declText;
    }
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
