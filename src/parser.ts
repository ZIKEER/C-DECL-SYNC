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
    
    // 匹配函数定义的正则表达式
    // 支持多行返回类型和参数
    // 格式: [返回类型] 函数名(参数) { 或 [返回类型] 函数名(参数)\n{
    const functionRegex = /^(\s*)(?:(static|inline|const)\s+)*(\w+(?:\s*\*)*)\s+(\w+)\s*\(([^)]*)\)\s*(?:__attribute__\s*\([^)]*\))?\s*(?:\{|$)/;
    
    let i = 0;
    let currentLine = '';
    
    while (i < lines.length) {
        currentLine = lines[i];
        
        // 跳过预处理指令和注释
        const trimmedLine = currentLine.trim();
        if (trimmedLine.startsWith('#') || 
            trimmedLine.startsWith('//') || 
            trimmedLine.startsWith('/*') ||
            trimmedLine === '') {
            i++;
            continue;
        }
        
        // 处理多行注释
        if (trimmedLine.includes('/*')) {
            while (i < lines.length && !lines[i].includes('*/')) {
                i++;
            }
            i++;
            continue;
        }
        
        // 检查是否是static函数
        if (/\bstatic\b/.test(trimmedLine)) {
            i++;
            continue;
        }
        
        // 尝试匹配函数定义
        // 处理可能跨多行的函数签名
        let fullSignature = '';
        let startLine = i;
        
        // 收集可能的函数签名(直到遇到 { 或 ; )
        while (i < lines.length) {
            const line = lines[i];
            fullSignature += ' ' + line.trim();
            
            if (line.includes('{') || line.includes(';')) {
                break;
            }
            i++;
        }
        
        // 检查是否是函数定义(有函数体)而不是声明
        if (fullSignature.includes('{') && !fullSignature.includes(';')) {
            // 检查是否是static函数
            if (/\bstatic\b/.test(fullSignature)) {
                i++;
                continue;
            }
            
            // 检查是否是typedef、struct、enum等
            if (/\b(typedef|struct|enum|union|namespace)\b/.test(fullSignature)) {
                i++;
                continue;
            }
            
            // 解析函数签名
            const parsed = parseFunctionSignature(fullSignature, startLine);
            if (parsed) {
                functions.push(parsed);
            }
        }
        
        i++;
    }
    
    return functions;
}

/**
 * 解析函数签名字符串
 */
function parseFunctionSignature(signature: string, line: number): CFunction | null {
    // 移除多余的空白字符
    signature = signature.replace(/\s+/g, ' ').trim();
    
    // 移除 __attribute__
    signature = signature.replace(/__attribute__\s*\(\([^)]*\)\)/g, '');
    
    // 匹配函数: 返回类型 + 函数名 + (参数)
    const match = signature.match(/^(?:(?:inline|const)\s+)*(\w+(?:\s*\*+)?)\s+(\w+)\s*\(([^)]*)\)/);
    
    if (!match) {
        return null;
    }
    
    let returnType = match[1].trim();
    const name = match[2].trim();
    let params = match[3].trim();
    
    // 跳过main函数
    if (name === 'main') {
        return null;
    }
    
    // 跳过一些特殊的函数
    const skipFunctions = ['if', 'while', 'for', 'switch', 'return', 'sizeof'];
    if (skipFunctions.includes(name)) {
        return null;
    }
    
    // 格式化返回类型中的指针
    returnType = returnType.replace(/\s*\*\s*/g, '* ');
    returnType = returnType.replace(/\*+\s*\*/g, '*');
    returnType = returnType.trim();
    
    // 处理参数中的指针格式
    params = formatParams(params);
    
    // 生成声明
    const declaration = `${returnType} ${name}(${params});`;
    
    return {
        returnType,
        name,
        params,
        declaration,
        line
    };
}

/**
 * 格式化参数列表
 */
function formatParams(params: string): string {
    if (!params || params.trim() === '') {
        return 'void';
    }
    
    // 分割参数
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
            paramList.push(formatParam(current.trim()));
            current = '';
        } else {
            current += char;
        }
    }
    
    if (current.trim()) {
        paramList.push(formatParam(current.trim()));
    }
    
    return paramList.join(', ');
}

/**
 * 格式化单个参数
 */
function formatParam(param: string): string {
    if (!param) return param;
    
    // 处理函数指针参数
    const funcPtrMatch = param.match(/(\w+(?:\s*\*+)?)\s*\(\s*\*\s*(\w*)\s*\)\s*\(([^)]*)\)/);
    if (funcPtrMatch) {
        const returnType = funcPtrMatch[1].replace(/\s*\*\s*/g, '* ').trim();
        const paramName = funcPtrMatch[2];
        const innerParams = funcPtrMatch[3].trim() || 'void';
        return `${returnType}(*${paramName})(${innerParams})`;
    }
    
    // 处理数组参数
    const arrayMatch = param.match(/(\w+(?:\s*\*+)?)\s+(\w+)\s*\[/);
    if (arrayMatch) {
        let type = arrayMatch[1].replace(/\s*\*\s*/g, '* ').trim();
        const rest = param.substring(param.indexOf('['));
        return `${type} ${param.replace(arrayMatch[0], '').match(/\w+/)?.[0] || ''} ${rest}`;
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
    
    // 匹配函数声明: 返回类型 函数名(参数);
    const lines = content.split('\n');
    
    for (const line of lines) {
        const trimmed = line.trim();
        
        // 跳过预处理指令和注释
        if (trimmed.startsWith('#') || 
            trimmed.startsWith('//') || 
            trimmed.startsWith('/*') ||
            trimmed === '') {
            continue;
        }
        
        // 匹配函数声明
        const match = trimmed.match(/^(\w+(?:\s*\*+)?)\s+(\w+)\s*\(([^)]*)\)\s*;/);
        if (match) {
            declarations.add(match[2].trim()); // 存储函数名
        }
    }
    
    return declarations;
}
