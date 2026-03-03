# C Declaration Sync

VSCode 插件，自动将 `.c` 文件中的非 `static` 函数声明同步到 `.h` 头文件。

## 功能

- 右键菜单快速同步函数声明
- 自动识别非 `static` 外部函数
- 智能查找同名 `.h` 文件（支持不同目录）
- 智能定位插入位置（在 `#include` 和数据结构之后）
- 自动跳过已存在的声明
- 支持创建新头文件

## 使用方法

1. 打开任意 `.c` 文件
2. 右键 → **C声明同步: 同步函数声明到头文件**
3. 插件自动完成声明同步

## 示例

**源文件 (demo.c):**
```c
#include "demo.h"

static int private_func(int x) {  // 会被跳过
    return x;
}

int add_numbers(int a, int b) {   // 会被导出
    return a + b;
}

void process_data(int* data, int size) {  // 会被导出
    // ...
}
```

**生成的声明 (demo.h):**
```c
#ifndef DEMO_H
#define DEMO_H

/* Function Declarations */

int add_numbers(int a, int b);
void process_data(int* data, int size);

#endif /* DEMO_H */
```

## 安装

### 从源码安装
```bash
npm install
npm run compile
```
按 `F5` 在 VSCode 中调试运行

### 打包安装
```bash
npm install -g @vscode/vsce
vsce package
```
生成 `.vsix` 文件，在 VSCode 中安装

## 支持

- 标准 C 函数定义
- 指针参数和返回值
- `const` 修饰符
- 多参数函数
