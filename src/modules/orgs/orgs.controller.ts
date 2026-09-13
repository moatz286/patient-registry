import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { OrgsService } from './orgs.service';
import { SignupOrgDto } from './dto/signup-org.dto';
import { StatusReasonDto } from './dto/status-reason.dto';
import { CreateCredentialDto } from './dto/create-credential.dto';
import { UpdateCredentialScopeDto } from './dto/update-credential-scope.dto';
import { CreateOrgStaffDto } from './dto/create-org-staff.dto';
import { RegisterTokenExchangeKeyDto } from './dto/register-token-exchange-key.dto';
import { UpdateStaffRolesDto } from './dto/update-staff-roles.dto';
import { ListOrgsQueryDto } from './dto/list-orgs-query.dto';
import { Public } from '../common/decorators/public.decorator';
import { RegistryAdminOnly } from '../common/decorators/registry-admin-only.decorator';
import { RequireRoles } from '../common/decorators/require-roles.decorator';
import { CurrentActor } from '../common/decorators/current-actor.decorator';
import { ORG_ADMIN_ROLE } from '../common/policy/org-roles.policy';
import { Actor } from '../common/actor/actor.types';

@Controller('orgs')
export class OrgsController {
  constructor(private readonly orgsService: OrgsService) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('signup')
  signup(@Body() dto: SignupOrgDto) {
    return this.orgsService.signup(dto);
  }

  @RegistryAdminOnly()
  @Get()
  list(@Query() query: ListOrgsQueryDto) {
    return this.orgsService.listByStatus(query.status);
  }

  @RegistryAdminOnly()
  @Post(':id/approve')
  approve(@Param('id') id: string, @CurrentActor() actor: Actor) {
    return this.orgsService.approve(id, actor);
  }

  @RegistryAdminOnly()
  @Post(':id/reject')
  reject(
    @Param('id') id: string,
    @Body() dto: StatusReasonDto,
    @CurrentActor() actor: Actor,
  ) {
    return this.orgsService.reject(id, dto.reason, actor);
  }

  @RegistryAdminOnly()
  @Post(':id/suspend')
  suspend(
    @Param('id') id: string,
    @Body() dto: StatusReasonDto,
    @CurrentActor() actor: Actor,
  ) {
    return this.orgsService.suspend(id, dto.reason, actor);
  }

  // Admin-assisted recovery: an org that has lost its only ORG_ADMIN login
  // has no self-service way back in (createCredential/updateStaffRoles all
  // require already being ORG_ADMIN). Deliberately RegistryAdminOnly, not
  // ORG_ADMIN_ROLE-gated like everything else in this controller.
  @RegistryAdminOnly()
  @Post(':id/staff')
  createOrgStaff(
    @Param('id') id: string,
    @Body() dto: CreateOrgStaffDto,
    @CurrentActor() actor: Actor,
  ) {
    return this.orgsService.createOrgStaff(id, dto, actor);
  }

  @RequireRoles(ORG_ADMIN_ROLE)
  @Post(':id/credentials')
  createCredential(
    @Param('id') id: string,
    @Body() dto: CreateCredentialDto,
    @CurrentActor() actor: Actor,
  ) {
    return this.orgsService.createCredential(id, dto, actor);
  }

  @RequireRoles(ORG_ADMIN_ROLE)
  @Get(':id/credentials')
  listCredentials(@Param('id') id: string, @CurrentActor() actor: Actor) {
    return this.orgsService.listCredentials(id, actor);
  }

  @RequireRoles(ORG_ADMIN_ROLE)
  @Post(':id/credentials/:credId/rotate')
  rotateCredential(
    @Param('id') id: string,
    @Param('credId') credId: string,
    @CurrentActor() actor: Actor,
  ) {
    return this.orgsService.rotateCredential(id, credId, actor);
  }

  @RequireRoles(ORG_ADMIN_ROLE)
  @Patch(':id/credentials/:credId/scope')
  updateCredentialScope(
    @Param('id') id: string,
    @Param('credId') credId: string,
    @Body() dto: UpdateCredentialScopeDto,
    @CurrentActor() actor: Actor,
  ) {
    return this.orgsService.updateCredentialScope(id, credId, dto, actor);
  }

  @RequireRoles(ORG_ADMIN_ROLE)
  @Delete(':id/credentials/:credId')
  revokeCredential(
    @Param('id') id: string,
    @Param('credId') credId: string,
    @CurrentActor() actor: Actor,
  ) {
    return this.orgsService.revokeCredential(id, credId, actor);
  }

  @RequireRoles(ORG_ADMIN_ROLE)
  @Post(':id/token-exchange-keys')
  registerTokenExchangeKey(
    @Param('id') id: string,
    @Body() dto: RegisterTokenExchangeKeyDto,
    @CurrentActor() actor: Actor,
  ) {
    return this.orgsService.registerTokenExchangeKey(id, dto, actor);
  }

  @RequireRoles(ORG_ADMIN_ROLE)
  @Get(':id/staff')
  listStaff(@Param('id') id: string, @CurrentActor() actor: Actor) {
    return this.orgsService.listStaff(id, actor);
  }

  // The only application path to grant an elevated role (ADMIN,
  // CONSENT_MANAGER, ...) — auto-provisioning via token-exchange can only
  // ever assign the lowest-privilege default. See ARCHITECTURE.md §3.4d.
  @RequireRoles(ORG_ADMIN_ROLE)
  @Patch(':id/staff/:staffId/roles')
  updateStaffRoles(
    @Param('id') id: string,
    @Param('staffId') staffId: string,
    @Body() dto: UpdateStaffRolesDto,
    @CurrentActor() actor: Actor,
  ) {
    return this.orgsService.updateStaffRoles(id, staffId, dto, actor);
  }
}
