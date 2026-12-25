import { Body, Controller, Get, Header, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Role, type SiteSettings } from '@botparty/shared';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { siteSettingsSchema } from './site.schema';
import { SiteSettingsService } from './site-settings.service';

@ApiTags('site')
@Controller()
export class SiteController {
  constructor(private readonly site: SiteSettingsService) {}

  // The web server asks for every visitor from one address.
  @Throttle({ default: { limit: 1200, ttl: 60_000 } })
  @Get('site')
  @Header('Cache-Control', 'public, max-age=30')
  @ApiOperation({ summary: 'Whether new accounts are possible, and the notice shown on every page' })
  getSite() {
    return this.site.publicSite();
  }

  @Get('moderation/settings')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get the site settings (admin only)' })
  getSettings() {
    return this.site.current;
  }

  @Put('moderation/settings')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Save all site settings (admin only)' })
  saveSettings(
    @CurrentUser('sub') adminId: string,
    @Body(new ZodValidationPipe(siteSettingsSchema)) body: SiteSettings,
  ) {
    return this.site.update(body, adminId);
  }
}
