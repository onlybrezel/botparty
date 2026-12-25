import { IsString, IsOptional, IsEnum, IsInt, IsUUID, Matches, Max, Min, MaxLength } from 'class-validator';
import { ModerationActionType } from '@botparty/shared';

export class ModerateUserDto {
  @IsString()
  @MaxLength(128)
  declare targetUserId: string;

  @IsEnum(ModerationActionType)
  declare action: ModerationActionType;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  /** Duration in seconds. Required for TIMEOUT, ignored for BAN/KICK/WARN */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(3600)
  durationSec?: number;
}

export class RemoveChatDto {
  /** ID of a person, or of a guest as shown in the room */
  @IsString()
  @Matches(/^(guest:[a-z0-9_-]{6,64}|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i)
  declare userId: string;

  @IsOptional()
  @IsUUID()
  robotId?: string;
}
