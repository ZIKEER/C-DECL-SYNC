/**
 * @file demo.c
 * @brief 示例C文件，用于测试插件功能
 */

#include "demo.h"
#include <stdio.h>
#include <stdlib.h>

/* 静态函数，不应被导出 */
static int private_helper(int x)
{
    return x * 2;
}

/* 普通外部函数，应该生成声明 */
int add_numbers(int a, int b)
{
    return a + b;
}

/* 带指针参数的函数 */
void swap_values(int* a, int* b)
{
    int temp = *a;
    *a = *b;
    *b = temp;
}

/* 返回指针的函数 */
char* create_string(int length)
{
    return (char*)malloc(length + 1);
}

/* 带多个参数的函数 */
float calculate_average(int* array, int size, int* max, int* min)
{
    if (size <= 0) return 0.0f;
    
    int sum = 0;
    *max = array[0];
    *min = array[0];
    
    for (int i = 0; i < size; i++) {
        sum += array[i];
        if (array[i] > *max) *max = array[i];
        if (array[i] < *min) *min = array[i];
    }
    
    return (float)sum / size;
}

/* 带函数指针参数的函数 */
void process_data(int* data, int size, int (*processor)(int))
{
    for (int i = 0; i < size; i++) {
        data[i] = processor(data[i]);
    }
}

/* 无参数函数 */
void initialize_module(void)
{
    printf("Module initialized\n");
}

/* 多级指针 */
int** create_2d_array(int rows, int cols)
{
    int** arr = (int**)malloc(rows * sizeof(int*));
    for (int i = 0; i < rows; i++) {
        arr[i] = (int*)malloc(cols * sizeof(int));
    }
    return arr;
}
