// src/validation/schemas.ts
import { z } from 'zod'

export const createDispatchSchema = z.object({
  recipientOrg: z.string().trim().min(2).max(120),
  destinationZone: z.string().trim().min(2).max(120),
  skuId: z.string().trim().min(1).max(120),
  quantity: z.number().int().positive().max(10000),
  courierId: z.string().trim().min(1).max(120).nullable().optional(),
  priority: z.enum(['STANDARD', 'EXPRESS']).default('STANDARD'),
})

export const restockSkuSchema = z.object({
  amount: z.number().int().positive().max(5000).default(50),
})

export const adjustStockSchema = z
  .object({
    delta: z
      .number()
      .int()
      .refine((val) => val !== 0 && Math.abs(val) <= 5000, {
        message: 'Delta must be a non-zero integer up to 5000',
      }),
    reason: z.string().trim().max(120).optional(),
  })
  .refine((p) => p.delta > 0 || !!p.reason, { message: 'A removal requires a reason.' })
