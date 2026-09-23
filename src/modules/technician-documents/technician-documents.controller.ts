import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { TechnicianDocumentsService } from './technician-documents.service';
import { UploadTechnicianDocumentDto } from './dto/upload-technician-document.dto';
import { RejectTechnicianDocumentDto } from './dto/reject-technician-document.dto';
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

// A technician's own uploaded credential documents — sub-resource of
// /technicians, same split rationale as PatientIdentityDocumentsController.
@Controller('technicians')
export class TechnicianSelfDocumentsController {
  constructor(private readonly documents: TechnicianDocumentsService) {}

  @RequireActorType('TECHNICIAN')
  @Throttle({ default: { limit: 10, ttl: 3_600_000 } })
  @Post('me/documents')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_UPLOAD_BYTES },
      fileFilter: imageOrPdfFilter,
    }),
  )
  upload(
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() dto: UploadTechnicianDocumentDto,
    @CurrentActor() actor: Actor,
  ) {
    if (actor.type !== 'TECHNICIAN')
      throw new ForbiddenException('Not permitted');
    if (!file) throw new BadRequestException('No file uploaded');
    return this.documents.uploadSelf(
      actor.technicianId,
      dto.documentType,
      file,
    );
  }

  @RequireActorType('TECHNICIAN')
  @Get('me/documents')
  listMine(@CurrentActor() actor: Actor) {
    if (actor.type !== 'TECHNICIAN')
      throw new ForbiddenException('Not permitted');
    return this.documents.listMine(actor.technicianId);
  }
}

@Controller('technician-documents')
export class TechnicianDocumentsController {
  constructor(private readonly documents: TechnicianDocumentsService) {}

  @RegistryAdminOnly()
  @Get()
  listPending(@CurrentActor() actor: Actor) {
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
    @Body() dto: RejectTechnicianDocumentDto,
    @CurrentActor() actor: Actor,
  ) {
    return this.documents.reject(id, dto.reason, actor);
  }
}
