// src/data/recipientDirectory.ts
export interface RecipientPreset {
  id: string
  orgName: string
  zone: string
  facilityType: string
  defaultPriority: 'STANDARD' | 'EXPRESS'
}

export interface ZoneGroup {
  zoneLabel: string
  recipients: RecipientPreset[]
}

export const HUB_RECIPIENT_DIRECTORY: Record<string, ZoneGroup[]> = {
  'tenant-bk-north': [
    {
      zoneLabel: 'North Brooklyn · Williamsburg & Greenpoint',
      recipients: [
        {
          id: 'rec-bk-01',
          orgName: 'Northside Clinic Labs',
          zone: 'Williamsburg South',
          facilityType: 'Diagnostic Lab',
          defaultPriority: 'EXPRESS',
        },
        {
          id: 'rec-bk-02',
          orgName: 'Bedford Ave Apothecary',
          zone: 'Williamsburg North',
          facilityType: 'Retail Pharmacy',
          defaultPriority: 'STANDARD',
        },
        {
          id: 'rec-bk-03',
          orgName: 'Harbor Apothecary',
          zone: 'Greenpoint Waterfront',
          facilityType: 'Compounding Pharmacy',
          defaultPriority: 'STANDARD',
        },
        {
          id: 'rec-bk-04',
          orgName: 'Morgan Ave Lab Logistics',
          zone: 'East Williamsburg',
          facilityType: 'Cold Storage Depot',
          defaultPriority: 'EXPRESS',
        },
      ],
    },
    {
      zoneLabel: 'Downtown & Waterfront · DUMBO, Navy Yard & Red Hook',
      recipients: [
        {
          id: 'rec-bk-05',
          orgName: 'Metro Diagnostics',
          zone: 'DUMBO Tech Corridor',
          facilityType: 'Pathology Center',
          defaultPriority: 'STANDARD',
        },
        {
          id: 'rec-bk-06',
          orgName: 'CryoBio Research Annex',
          zone: 'Brooklyn Navy Yard',
          facilityType: 'Biotech Facility',
          defaultPriority: 'EXPRESS',
        },
        {
          id: 'rec-bk-07',
          orgName: 'Borough Hall Urgent Care',
          zone: 'Downtown Brooklyn',
          facilityType: 'Urgent Care Clinic',
          defaultPriority: 'EXPRESS',
        },
        {
          id: 'rec-bk-08',
          orgName: 'Maritime Cold Storage',
          zone: 'Red Hook Piers',
          facilityType: 'Freight Terminal',
          defaultPriority: 'EXPRESS',
        },
      ],
    },
    {
      zoneLabel: 'Central & Brownstone · Park Slope, Fort Greene & Cobble Hill',
      recipients: [
        {
          id: 'rec-bk-09',
          orgName: 'DeKalb Specialty Pharmacy',
          zone: 'Fort Greene Medical Row',
          facilityType: 'Specialty Rx',
          defaultPriority: 'EXPRESS',
        },
        {
          id: 'rec-bk-10',
          orgName: 'Methodist Outpatient Lab',
          zone: 'Park Slope 7th Ave',
          facilityType: 'Hospital Outpatient',
          defaultPriority: 'STANDARD',
        },
        {
          id: 'rec-bk-11',
          orgName: 'Atlantic Health Partners',
          zone: 'Cobble Hill',
          facilityType: 'Medical Group',
          defaultPriority: 'STANDARD',
        },
        {
          id: 'rec-bk-12',
          orgName: 'Court Street Compounding',
          zone: 'Carroll Gardens',
          facilityType: 'Compounding Pharmacy',
          defaultPriority: 'STANDARD',
        },
      ],
    },
    {
      zoneLabel: 'East & South · Bushwick, Bed-Stuy & Sunset Park',
      recipients: [
        {
          id: 'rec-bk-13',
          orgName: 'Wyckoff Community Health',
          zone: 'Bushwick Central',
          facilityType: 'Community Clinic',
          defaultPriority: 'EXPRESS',
        },
        {
          id: 'rec-bk-14',
          orgName: 'Heritage Family Dispensary',
          zone: 'Bed-Stuy Fulton St',
          facilityType: 'Neighborhood Pharmacy',
          defaultPriority: 'STANDARD',
        },
        {
          id: 'rec-bk-15',
          orgName: 'Harborview Pathology',
          zone: 'Sunset Park Industrial',
          facilityType: 'Reference Lab',
          defaultPriority: 'STANDARD',
        },
      ],
    },
  ],
  'tenant-qns-central': [
    {
      zoneLabel: 'West Queens · Astoria, LIC & Sunnyside',
      recipients: [
        {
          id: 'rec-qn-01',
          orgName: 'Queens Mobility Hub',
          zone: 'Astoria Ditmars',
          facilityType: 'Fleet Micro-Depot',
          defaultPriority: 'EXPRESS',
        },
        {
          id: 'rec-qn-02',
          orgName: 'Vernon Blvd Surgical Supply',
          zone: 'Long Island City',
          facilityType: 'Medical Supply',
          defaultPriority: 'STANDARD',
        },
        {
          id: 'rec-qn-03',
          orgName: 'Queens Blvd Apothecary',
          zone: 'Sunnyside Gardens',
          facilityType: 'Retail Pharmacy',
          defaultPriority: 'STANDARD',
        },
      ],
    },
    {
      zoneLabel: 'Central Queens · Ridgewood, Maspeth, Jackson Heights & Forest Hills',
      recipients: [
        {
          id: 'rec-qn-04',
          orgName: 'Grand Ave Fleet Service',
          zone: 'Maspeth Industrial',
          facilityType: 'Maintenance Hub',
          defaultPriority: 'STANDARD',
        },
        {
          id: 'rec-qn-05',
          orgName: 'Roosevelt Community Clinic',
          zone: 'Jackson Heights',
          facilityType: 'Outpatient Clinic',
          defaultPriority: 'EXPRESS',
        },
        {
          id: 'rec-qn-06',
          orgName: 'Austin Street Medical',
          zone: 'Forest Hills',
          facilityType: 'Medical Plaza',
          defaultPriority: 'STANDARD',
        },
      ],
    },
  ],
}
