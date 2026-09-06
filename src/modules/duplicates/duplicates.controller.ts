import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { DuplicatesService } from './duplicates.service';
import { ResolveDuplicateDto } from './dto/resolve-duplicate.dto';
import { RegistryAdminOnly } from '../common/decorators/registry-admin-only.decorator';
import { CurrentActor } from '../common/decorators/current-actor.decorator';
import { Actor } from '../common/actor/actor.types';

@RegistryAdminOnly()
@Controller('duplicates')
export class DuplicatesController {
  constructor(private readonly duplicatesService: DuplicatesService) {}

  @Get()
  listPending() {
    return this.duplicatesService.listPending();
  }

  @Post(':id/resolve')
  resolve(
    @Param('id') id: string,
    @Body() dto: ResolveDuplicateDto,
    @CurrentActor() actor: Actor,
  ) {
    return this.duplicatesService.resolve(id, dto.status, actor);
  }
}
