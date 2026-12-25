import { IsIn, IsString, IsOptional, IsInt, IsUUID, Matches, Max, Min, MaxLength } from 'class-validator';
import { LIMITS, ModerationActionType } from '@botparty/shared';

const ACTIONS = [
  ModerationActionType.TIMEOUT,
  ModerationActionType.KICK,
  ModerationActionType.BAN,
  ModerationActionType.UNBAN,
] as const;

export class ModerateUserDto {
  @IsString()
  @MaxLength(128)
  declare targetUserId: string;

  @IsIn(ACTIONS)
  declare action: (typeof ACTIONS)[number];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  /** Duration in seconds. Required for TIMEOUT, ignored for the other actions */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(LIMITS.MOD_TIMEOUT_MAX_SEC)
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
