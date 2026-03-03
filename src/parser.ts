/**
 * C语言函数信息接口
 */
export interface CFunction {
    /** 返回类型 */
    returnType: string;
    /** 函数名 */
    name: string;
    /** 参数列表(完整字符串) */
    params: string;
    /** 函数声明完整字符串 */
    declaration: string;
    /** 函数定义起始行 */
    line: number;
}

/**
 * 解析C文件，提取非static外部函数
 * @param content C文件内容
 * @returns 函数列表
 */
export function parseCFunctions(content: string): CFunction[] {
    const functions: CFunction[] = [];
    const lines = content.split('\n');
    
    let i = 0;
    
    while (i < lines.length) {
        // 跳过空白、注释、预处理指令
        const skipResult = skipNonCode(lines, i);
        i = skipResult.index;
        
        if (i >= lines.length) {
            break;
        }
        
        // 检查是否是static
        if (/\bstatic\b/.test(lines[i].trim())) {
            // 跳过static函数或变量
            i = skipFunctionBody(lines, i);
            continue;
        }
        
        // 跳过typedef、struct、enum、union等
        const trimmed = lines[i].trim();
        if (/^(typedef|struct|enum|union)\b/.test(trimmed)) {
            i = skipBlock(lines, i);
            continue;
        }
        
        // 尝试匹配函数定义
        const result = tryParseFunction(lines, i);
        
        if (result.func) {
            functions.push(result.func);
        }
        
        i = result.nextIndex;
    }
    
    return functions;
}

/**
 * 跳过空白、注释、预处理指令
 */
function skipNonCode(lines: string[], startIdx: number): { index: number } {
    let i = startIdx;
    
    while (i < lines.length) {
        const trimmed = lines[i].trim();
        
        // 空行
        if (trimmed === '') {
            i++;
            continue;
        }
        
        // 预处理指令
        if (trimmed.startsWith('#')) {
            i++;
            continue;
        }
        
        // 单行注释
        if (trimmed.startsWith('//')) {
            i++;
            continue;
        }
        
        // 多行注释
        if (trimmed.startsWith('/*')) {
            // 查找注释结束
            if (trimmed.includes('*/')) {
                // 注释在同一行结束
                i++;
                continue;
            } else {
                // 多行注释
                i++;
                while (i < lines.length && !lines[i].includes('*/')) {
                    i++;
                }
                i++; // 跳过包含 */ 的行
                continue;
            }
        }
        
        // 检查行内是否有注释开始
        const commentStart = trimmed.indexOf('/*');
        if (commentStart !== -1 && !trimmed.includes('*/')) {
            // 行内开始的多行注释
            i++;
            while (i < lines.length && !lines[i].includes('*/')) {
                i++;
            }
            i++;
            continue;
        }
        
        break;
    }
    
    return { index: i };
}

/**
 * 尝试解析函数定义
 */
function tryParseFunction(lines: string[], startIdx: number): { func: CFunction | null; nextIndex: number } {
    let i = startIdx;
    
    // 收集函数签名（直到遇到 { 或 ;）
    let signatureLines: string[] = [];
    let foundBrace = false;
    let foundSemi = false;
    let braceOnSameLine = false;
    
    while (i < lines.length) {
        // 先跳过注释
        const skipResult = skipNonCode(lines, i);
        if (skipResult.index > i) {
            // 有注释被跳过，但如果已经有签名内容，继续
            if (signatureLines.length > 0) {
                i = skipResult.index;
                continue;
            } else {
                i = skipResult.index;
                if (i >= lines.length) break;
            }
        }
        
        const line = lines[i];
        const trimmed = line.trim();
        
        if (trimmed === '') {
            i++;
            continue;
        }
        
        // 检查是否有 { 和 ; 
        const hasBrace = trimmed.includes('{');
        const hasSemi = trimmed.includes(';');
        
        // 移除行内注释
        let cleanLine = trimmed;
        const lineCommentIdx = cleanLine.indexOf('//');
        if (lineCommentIdx !== -1) {
            cleanLine = cleanLine.substring(0, lineCommentIdx).trim();
        }
        
        // 移除行内多行注释
        const mlCommentStart = cleanLine.indexOf('/*');
        const mlCommentEnd = cleanLine.indexOf('*/');
        if (mlCommentStart !== -1) {
            if (mlCommentEnd !== -1 && mlCommentEnd > mlCommentStart) {
                cleanLine = cleanLine.substring(0, mlCommentStart) + cleanLine.substring(mlCommentEnd + 2);
            } else {
                cleanLine = cleanLine.substring(0, mlCommentStart);
            }
        }
        
        signatureLines.push(cleanLine);
        
        if (hasBrace) {
            foundBrace = true;
            braceOnSameLine = true;
            break;
        }
        if (hasSemi) {
            foundSemi = true;
            break;
        }
        
        i++;
    }
    
    // 只处理函数定义（有函数体），跳过声明
    if (!foundBrace || foundSemi) {
        return { func: null, nextIndex: i + 1 };
    }
    
    const fullSignature = signatureLines.join(' ');
    
    // 再次检查static
    if (/\bstatic\b/.test(fullSignature)) {
        return { func: null, nextIndex: skipFunctionBody(lines, i) };
    }
    
    // 解析函数签名
    const parsed = parseFunctionSignature(fullSignature, startIdx);
    
    if (!parsed) {
        return { func: null, nextIndex: i + 1 };
    }
    
    // 跳过函数体
    let nextIdx = i;
    if (braceOnSameLine) {
        // { 在签名同一行，需要跳过函数体
        nextIdx = skipFunctionBodyFromBrace(lines, i);
    } else {
        nextIdx = i + 1;
    }
    
    return { func: parsed, nextIndex: nextIdx };
}

/**
 * 从包含 { 的行开始跳过函数体
 */
function skipFunctionBodyFromBrace(lines: string[], startIdx: number): number {
    let braceCount = 0;
    let i = startIdx;
    
    while (i < lines.length) {
        const line = lines[i];
        
        // 统计括号
        for (const ch of line) {
            if (ch === '{') {
                braceCount++;
            } else if (ch === '}') {
                braceCount--;
                if (braceCount === 0) {
                    return i + 1;
                }
            }
        }
        
        i++;
    }
    
    return i;
}

/**
 * 跳过函数定义（从函数签名行开始）
 */
function skipFunctionBody(lines: string[], startIdx: number): number {
    let i = startIdx;
    let braceCount = 0;
    let foundOpenBrace = false;
    
    // 先找到 {
    while (i < lines.length && !foundOpenBrace) {
        const line = lines[i];
        
        // 跳过注释中的括号
        let inComment = false;
        let inString = false;
        let stringChar = '';
        
        for (let j = 0; j < line.length; j++) {
            const ch = line[j];
            
            if (inString) {
                if (ch === stringChar && line[j - 1] !== '\\') {
                    inString = false;
                }
                continue;
            }
            
            if (inComment) {
                if (ch === '*' && line[j + 1] === '/') {
                    inComment = false;
                    j++;
                }
                continue;
            }
            
            if (ch === '/' && line[j + 1] === '*') {
                inComment = true;
                j++;
                continue;
            }
            
            if (ch === '/' && line[j + 1] === '/') {
                break; // 行注释，忽略后面
            }
            
            if (ch === '"' || ch === "'") {
                inString = true;
                stringChar = ch;
                continue;
            }
            
            if (ch === '{') {
                braceCount++;
                foundOpenBrace = true;
            } else if (ch === '}') {
                braceCount--;
                if (braceCount === 0) {
                    return i + 1;
                }
            }
        }
        
        i++;
    }
    
    // 继续跳过直到匹配的 }
    while (i < lines.length && braceCount > 0) {
        const line = lines[i];
        
        for (const ch of line) {
            if (ch === '{') {
                braceCount++;
            } else if (ch === '}') {
                braceCount--;
                if (braceCount === 0) {
                    return i + 1;
                }
            }
        }
        
        i++;
    }
    
    return i;
}

/**
 * 跳过结构体/枚举等块
 */
function skipBlock(lines: string[], startIdx: number): number {
    let i = startIdx;
    let braceCount = 0;
    let foundBrace = false;
    
    while (i < lines.length) {
        const line = lines[i];
        
        for (const ch of line) {
            if (ch === '{') {
                braceCount++;
                foundBrace = true;
            } else if (ch === '}') {
                braceCount--;
            }
        }
        
        if (foundBrace && braceCount === 0) {
            // 检查是否有分号
            if (line.includes(';')) {
                return i + 1;
            }
        }
        
        // 对于没有大括号的typedef，遇到分号就结束
        if (!foundBrace && line.includes(';')) {
            return i + 1;
        }
        
        i++;
    }
    
    return i;
}

/**
 * 解析函数签名字符串
 */
function parseFunctionSignature(signature: string, line: number): CFunction | null {
    // 预处理：移除多余空白、__attribute__等
    signature = signature.replace(/\s+/g, ' ').trim();
    signature = signature.replace(/__attribute__\s*\(\([^)]*\)\)/g, '');
    signature = signature.replace(/\s*\{\s*$/, ''); // 移除末尾的 {
    signature = signature.trim();
    
    // 找到左括号位置
    const parenIdx = signature.indexOf('(');
    if (parenIdx === -1) {
        return null;
    }
    
    // 找到对应的右括号
    let depth = 0;
    let endParenIdx = -1;
    for (let i = parenIdx; i < signature.length; i++) {
        if (signature[i] === '(') depth++;
        else if (signature[i] === ')') depth--;
        if (depth === 0) {
            endParenIdx = i;
            break;
        }
    }
    
    if (endParenIdx === -1) {
        return null;
    }
    
    // 提取参数部分
    const paramsStr = signature.substring(parenIdx + 1, endParenIdx).trim();
    
    // 提取返回类型和函数名部分
    const beforeParen = signature.substring(0, parenIdx).trim();
    
    // 从后往前找最后一个空格，分隔返回类型和函数名
    const lastSpaceIdx = beforeParen.lastIndexOf(' ');
    if (lastSpaceIdx === -1) {
        return null; // 没有返回类型
    }
    
    const returnType = beforeParen.substring(0, lastSpaceIdx).trim();
    const name = beforeParen.substring(lastSpaceIdx + 1).trim();
    
    // 验证函数名是否有效
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) {
        return null;
    }
    
    // 跳过main函数
    if (name === 'main') {
        return null;
    }
    
    // 跳过控制语句
    const skipNames = ['if', 'while', 'for', 'switch', 'return', 'sizeof', 'typeof'];
    if (skipNames.includes(name)) {
        return null;
    }
    
    // 格式化参数
    const formattedParams = formatParams(paramsStr);
    
    // 格式化返回类型中的指针
    const formattedReturnType = formatReturnType(returnType);
    
    // 生成声明
    const declaration = `${formattedReturnType} ${name}(${formattedParams});`;
    
    return {
        returnType: formattedReturnType,
        name,
        params: formattedParams,
        declaration,
        line
    };
}

/**
 * 格式化返回类型
 */
function formatReturnType(type: string): string {
    type = type.replace(/\s+\*/g, '*');
    type = type.replace(/\*\s+/g, '* ');
    return type.trim();
}

/**
 * 格式化参数列表
 */
function formatParams(params: string): string {
    if (!params || params.trim() === '') {
        return 'void';
    }
    
    const paramList: string[] = [];
    let current = '';
    let depth = 0;
    
    for (const char of params) {
        if (char === '(' || char === '[') {
            depth++;
            current += char;
        } else if (char === ')' || char === ']') {
            depth--;
            current += char;
        } else if (char === ',' && depth === 0) {
            paramList.push(formatSingleParam(current.trim()));
            current = '';
        } else {
            current += char;
        }
    }
    
    if (current.trim()) {
        paramList.push(formatSingleParam(current.trim()));
    }
    
    return paramList.join(', ');
}

/**
 * 格式化单个参数
 */
function formatSingleParam(param: string): string {
    if (!param) return param;
    
    // 处理函数指针参数
    const funcPtrMatch = param.match(/^(.+?)\s*\(\s*\*\s*(\w*)\s*\)\s*\(([^)]*)\)$/);
    if (funcPtrMatch) {
        const returnType = formatReturnType(funcPtrMatch[1].trim());
        const paramName = funcPtrMatch[2];
        const innerParams = funcPtrMatch[3].trim() || 'void';
        return `${returnType} (*${paramName})(${innerParams})`;
    }
    
    // 处理数组参数
    const arrayMatch = param.match(/^(.+?)\s+(\w+)\s*(\[[^\]]*\])$/);
    if (arrayMatch) {
        const type = formatReturnType(arrayMatch[1].trim());
        const paramName = arrayMatch[2];
        const size = arrayMatch[3];
        return `${type} ${paramName}${size}`;
    }
    
    // 标准化指针格式
    param = param.replace(/\s*\*\s*/g, '* ');
    param = param.replace(/\*+\s*\*/g, '*');
    
    return param.trim();
}

/**
 * 从.h文件内容中提取已有的函数声明
 */
export function parseExistingDeclarations(content: string): Set<string> {
    const declarations = new Set<string>();
    const lines = content.split('\n');
    
    for (const line of lines) {
        let trimmed = line.trim();
        
        // 跳过预处理指令、注释和空行
        if (trimmed.startsWith('#') || 
            trimmed.startsWith('//') || 
            trimmed.startsWith('/*') ||
            trimmed === '') {
            continue;
        }
        
        // 移除行内注释
        const commentIdx = trimmed.indexOf('//');
        if (commentIdx !== -1) {
            trimmed = trimmed.substring(0, commentIdx).trim();
        }
        
        // 匹配函数声明
        const parenIdx = trimmed.indexOf('(');
        const semiIdx = trimmed.indexOf(';');
        
        if (parenIdx !== -1 && semiIdx !== -1 && semiIdx > parenIdx) {
            const beforeParen = trimmed.substring(0, parenIdx).trim();
            const lastSpaceIdx = beforeParen.lastIndexOf(' ');
            
            if (lastSpaceIdx !== -1) {
                const name = beforeParen.substring(lastSpaceIdx + 1).trim();
                if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) {
                    declarations.add(name);
                }
            }
        }
    }
    
    return declarations;
}
