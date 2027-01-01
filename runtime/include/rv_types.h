#ifndef RV_TYPES_H
#define RV_TYPES_H
#include <stdint.h>
#include <stddef.h>
typedef uint8_t u8; typedef uint16_t u16; typedef uint32_t u32;
typedef int8_t s8; typedef int16_t s16; typedef int32_t s32;
typedef volatile u16 vu16; typedef volatile u32 vu32;
#define ARRAY_LEN(a) (sizeof(a) / sizeof((a)[0]))
#endif
