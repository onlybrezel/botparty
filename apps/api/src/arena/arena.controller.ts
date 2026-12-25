import { Controller, Get, Headers, HttpCode, HttpStatus, Inject, Post, Res, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { ApiBearerAuth, ApiExcludeEndpoint, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

@ApiTags('arena')
@Controller('arena')
export class ArenaController {
  /** Not the secret of the sign-in, so a ticket opens nothing but the game. */
  private readonly secret: string;

  constructor(
    @Inject(JwtService) private readonly jwt: Pick<JwtService, 'sign' | 'verify'>,
    @Inject(ConfigService) config: Pick<ConfigService, 'getOrThrow'>,
  ) {
    this.secret = `${config.getOrThrow<string>('JWT_SECRET')}:arena`;
  }

  @Post('ticket')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get a ticket to enter the robot football under the own name, valid for one minute' })
  ticket(@CurrentUser('username') name: string) {
    return { ticket: this.jwt.sign({ name }, { secret: this.secret, expiresIn: '1m' }) };
  }

  /** nginx asks for the name before it passes a connection on to the game. Guests get none. */
  @Get('name')
  @Public()
  @SkipThrottle()
  @ApiExcludeEndpoint()
  @HttpCode(HttpStatus.NO_CONTENT)
  name(
    @Headers('x-original-uri') uri = '',
    @Res({ passthrough: true }) reply: { header(name: string, value: string): unknown },
  ) {
    const ticket = new URLSearchParams(uri.split('?').slice(1).join('?')).get('ticket');
    if (!ticket) return;
    try {
      reply.header('X-Arena-Name', this.jwt.verify<{ name: string }>(ticket, { secret: this.secret }).name);
    } catch {
      // An old ticket: the page asks for a new one with its next connection.
    }
  }
}
