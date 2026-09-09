import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { IdentityDocumentsService } from './identity-documents.service';
import { UploadIdentityDocumentDto } from './dto/upload-identity-document.dto';
import { RejectIdentityDocumentDto } from './dto/reject-identity-document.dto';
import { ListIdentityDocumentsQueryDto } from './dto/list-identity-documents-query.dto';
import { RequireActorType } from '../common/decorators/require-actor-type.decorator';
import { RegistryAdminOnly } from '../common/decorators/registry-admin-only.decorator';
import { CurrentActor } from '../common/decorators/current-actor.decorator';
import { Actor } from '../common/actor/actor.types';

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

function imageOrPdfFilter(
  _req: unknown,
  file: Express.Multer.File,
  cb: (error: Error | null, acceptFile: boolean) => void,
) {
  if (
    !file.mimetype.startsWith('image/') &&
    file.mimetype !== 'application/pdf'
  ) {
    return cb(
      new BadRequestException('Only image or PDF files are allowed'),
      false,
    );
  }
  cb(null, true);
}

// A patient's own uploaded documents — sub-resource of /patients, kept in
// this module (not patients.controller.ts) since document storage/review
// is a distinct capability from patient identity itself.
@Controller('patients')
export class PatientIdentityDocumentsController {
  constructor(private readonly documents: IdentityDocumentsService) {}

  @RequireActorType('STAFF_USER')
  @Post(':id/identity-documents')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_UPLOAD_BYTES },
      fileFilter: imageOrPdfFilter,
    }),
  )
  upload(
    @Param('id') patientId: string,
    @Body() dto: UploadIdentityDocumentDto,
    @UploadedFile() file: Express.Multer.File | undefined,
    @CurrentActor() actor: Actor,
  ) {
    if (!file) throw new BadRequestException('No file uploaded');
    return this.documents.upload(patientId, dto.documentType, file, actor);
  }

  @RequireActorType('STAFF_USER')
  @Get(':id/identity-documents')
  listForPatient(@Param('id') patientId: string, @CurrentActor() actor: Actor) {
    return this.documents.listForPatient(patientId, actor);
  }
}

@Controller('identity-documents')
export class IdentityDocumentsController {
  constructor(private readonly documents: IdentityDocumentsService) {}

  @RegistryAdminOnly()
  @Get()
  listPending(
    @Query() query: ListIdentityDocumentsQueryDto,
    @CurrentActor() actor: Actor,
  ) {
    // Only PENDING is supported today — the review queue is the only
    // cross-patient listing need; APPROVED/REJECTED history is viewed
    // per-patient via listForPatient.
    void query;
    return this.documents.listPending(actor);
  }

  @RegistryAdminOnly()
  @Get(':id/review-url')
  getReviewUrl(@Param('id') id: string, @CurrentActor() actor: Actor) {
    return this.documents.getReviewUrl(id, actor);
  }

  @RegistryAdminOnly()
  @Post(':id/approve')
  approve(@Param('id') id: string, @CurrentActor() actor: Actor) {
    return this.documents.approve(id, actor);
  }

  @RegistryAdminOnly()
  @Post(':id/reject')
  reject(
    @Param('id') id: string,
    @Body() dto: RejectIdentityDocumentDto,
    @CurrentActor() actor: Actor,
  ) {
    return this.documents.reject(id, dto.reason, actor);
  }
}
