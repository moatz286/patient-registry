export type Actor =
  | {
      type: 'STAFF_USER';
      staffUserId: string;
      organizationId: string;
      roles: string[];
      isRegistryAdmin: boolean;
    }
  | {
      type: 'SERVICE_CREDENTIAL';
      credentialId: string;
      organizationId: string;
      scope: string[];
    }
  | { type: 'PATIENT'; patientId: string }
  | { type: 'TECHNICIAN'; technicianId: string };

export interface RequestWithActor {
  actor?: Actor;
}
