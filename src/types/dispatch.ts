// src/types/dispatch.ts
export type CourierStatus = 'AVAILABLE' | 'ON_ROUTE' | 'OFF_SHIFT'
export type DispatchStatus = 'QUEUED' | 'IN_TRANSIT' | 'DELIVERED' | 'EXCEPTION'

export interface Tenant {
  id: string
  name: string
  regionCode: string
  activeHubAddress: string
}

export interface InventorySku {
  id: string
  tenantId: string
  skuCode: string
  name: string
  category: string
  unitsOnHand: number
  reorderThreshold: number
}

export interface Courier {
  id: string
  tenantId: string
  fullName: string
  vehicle: string
  status: CourierStatus
  activeLoadCount: number
  maxCapacity: number
}

export interface DispatchBatch {
  id: string
  tenantId: string
  manifestCode: string
  destinationZone: string
  recipientOrg: string
  skuId: string
  skuName: string
  quantity: number
  courierId: string | null
  courierName: string
  status: DispatchStatus
  priority: 'STANDARD' | 'EXPRESS'
  updatedAt: string
}

export interface AuditEvent {
  id: string
  tenantId: string
  entityType: string
  entityId: string
  action: string
  actorRole: string
  previousState: Record<string, unknown> | null
  nextState: Record<string, unknown> | null
  createdAt: string
}
