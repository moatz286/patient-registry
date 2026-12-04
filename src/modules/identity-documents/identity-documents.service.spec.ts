import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { IdentityDocumentsService } from './identity-documents.service';
import { Actor } from '../common/actor/actor.types';

describe('IdentityDocumentsService', () => {
  const facilityStaff: Actor = {
    type: 'STAFF_USER',
    staffUserId: 'staff-1',
    organizationId: 'org-1',
    roles: ['ADMIN'],
    isRegistryAdmin: false,
  };
  const otherOrgStaff: Actor = { ...facilityStaff, organizationId: 'org-2' };
  const registryAdmin: Actor = {
    type: 'STAFF_USER',
    staffUserId: 'admin-1',
    organizationId: 'registry-org',
    roles: ['ADMIN'],
    isRegistryAdmin: true,
  };

  const patientRow = { id: 'patient-1' };
  const pendingDoc = {
    id: 'doc-1',
    patientId: 'patient-1',
    documentType: 'NATIONAL_ID_FRONT',
    storagePath: 'identity-documents/patient-1/abc.jpg',
    status: 'PENDING',
    uploadedByOrgId: 'org-1',
    reviewedAt: null,
    rejectionReason: null,
    createdAt: new Date(),
  };

  const buildService = (
    opts: {
      patient?: typeof patientRow | null;
      document?: typeof pendingDoc | null;
      documents?: (typeof pendingDoc)[];
    } = {},
  ) => {
    const prisma = {
      patient: {
        findUnique: jest
          .fn()
          .mockResolvedValue(
            opts.patient === undefined ? patientRow : opts.patient,
          ),
        update: jest
          .fn<
            Promise<Record<string, unknown>>,
            [{ where: { id: string }; data: Record<string, unknown> }]
          >()
          .mockResolvedValue({}),
      },
      identityDocument: {
        create: jest
          .fn<Promise<typeof pendingDoc>, [{ data: Record<string, unknown> }]>()
          .mockResolvedValue(pendingDoc),
        findUnique: jest
          .fn()
          .mockResolvedValue(
            opts.document === undefined ? pendingDoc : opts.document,
          ),
        findMany: jest.fn().mockResolvedValue(opts.documents ?? [pendingDoc]),
        update: jest
          .fn()
          .mockImplementation(
            ({ data }: { data: Record<string, unknown> }) => ({
              ...pendingDoc,
              ...data,
            }),
          ),
      },
      $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    };
    const auditLog = { record: jest.fn().mockResolvedValue(undefined) };
    const storage = {
      upload: jest.fn().mockResolvedValue(undefined),
      getSignedReadUrl: jest
        .fn()
        .mockResolvedValue('https://signed.example/doc'),
      delete: jest.fn().mockResolvedValue(undefined),
    };
    const service = new IdentityDocumentsService(
      prisma as any,
      auditLog as any,
      storage as any,
      { sendIdentityDocumentReviewed: jest.fn() } as any,
    );
    return { service, prisma, auditLog, storage };
  };

  const file = {
    buffer: Buffer.from('x'),
    mimetype: 'image/jpeg',
    originalname: 'id.jpg',
  };

  describe('upload', () => {
    it('rejects a non-STAFF_USER actor', async () => {
      const { service } = buildService();
      const credentialActor: Actor = {
        type: 'SERVICE_CREDENTIAL',
        credentialId: 'c1',
        organizationId: 'org-1',
        scope: [],
      };
      await expect(
        service.upload(
          'patient-1',
          'NATIONAL_ID_FRONT' as any,
          file,
          credentialActor,
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('404s when the patient does not exist', async () => {
      const { service } = buildService({ patient: null });
      await expect(
        service.upload(
          'patient-1',
          'NATIONAL_ID_FRONT' as any,
          file,
          facilityStaff,
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('stores the file and creates a PENDING document record', async () => {
      const { service, storage, prisma } = buildService();
      await service.upload(
        'patient-1',
        'NATIONAL_ID_FRONT',
        file,
        facilityStaff,
      );

      expect(storage.upload).toHaveBeenCalledWith(
        expect.stringContaining('identity-documents/patient-1/'),
        file.buffer,
        file.mimetype,
      );
      const [createCall] = prisma.identityDocument.create.mock.calls[0];
      expect(createCall.data).toMatchObject({
        patientId: 'patient-1',
        uploadedByOrgId: 'org-1',
        uploadedByActorId: 'staff-1',
      });
    });

    it('never returns the internal storage path', async () => {
      const { service } = buildService();
      const result = await service.upload(
        'patient-1',
        'NATIONAL_ID_FRONT',
        file,
        facilityStaff,
      );
      expect(result).not.toHaveProperty('storagePath');
    });
  });

  describe('listForPatient', () => {
    it("scopes a facility caller to their own org's uploads", async () => {
      const { service, prisma } = buildService();
      await service.listForPatient('patient-1', facilityStaff);
      expect(prisma.identityDocument.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { patientId: 'patient-1', uploadedByOrgId: 'org-1' },
        }),
      );
    });

    it('lets a registry admin see all uploads for a patient', async () => {
      const { service, prisma } = buildService();
      await service.listForPatient('patient-1', registryAdmin);
      expect(prisma.identityDocument.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { patientId: 'patient-1' } }),
      );
    });
  });

  describe('registry-admin-only actions', () => {
    it('rejects listPending for a non-registry-admin', async () => {
      const { service } = buildService();
      await expect(service.listPending(facilityStaff)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('rejects getReviewUrl for a non-registry-admin', async () => {
      const { service } = buildService();
      await expect(
        service.getReviewUrl('doc-1', otherOrgStaff),
      ).rejects.toThrow(ForbiddenException);
    });

    it('mints a signed URL for a registry admin', async () => {
      const { service, storage } = buildService();
      const result = await service.getReviewUrl('doc-1', registryAdmin);
      expect(storage.getSignedReadUrl).toHaveBeenCalledWith(
        pendingDoc.storagePath,
      );
      expect(result).toEqual({ url: 'https://signed.example/doc' });
    });
  });

  describe('approve', () => {
    it('sets the document APPROVED and the patient identityVerifiedAt in one transaction', async () => {
      const { service, prisma } = buildService();
      await service.approve('doc-1', registryAdmin);

      expect(prisma.$transaction).toHaveBeenCalled();
      const [updateCall] = prisma.patient.update.mock.calls[0];
      expect(updateCall.where).toEqual({ id: 'patient-1' });
      expect(updateCall.data.identityVerifiedAt).toBeInstanceOf(Date);
    });

    it('rejects approving a document that was already reviewed', async () => {
      const { service } = buildService({
        document: { ...pendingDoc, status: 'APPROVED' },
      });
      await expect(service.approve('doc-1', registryAdmin)).rejects.toThrow(
        'already been reviewed',
      );
    });

    it('requires a registry admin', async () => {
      const { service } = buildService();
      await expect(service.approve('doc-1', facilityStaff)).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('reject', () => {
    it('sets the document REJECTED with a reason, audited as DENY', async () => {
      const { service, auditLog } = buildService();
      await service.reject('doc-1', 'blurry photo', registryAdmin);

      expect(auditLog.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'IDENTITY_DOCUMENT_REJECTED',
          outcome: 'DENY',
        }),
      );
    });

    it('rejects re-reviewing an already-reviewed document', async () => {
      const { service } = buildService({
        document: { ...pendingDoc, status: 'REJECTED' },
      });
      await expect(
        service.reject('doc-1', 'blurry photo', registryAdmin),
      ).rejects.toThrow('already been reviewed');
    });
  });
});
