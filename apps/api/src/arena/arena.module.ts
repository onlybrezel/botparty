import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ArenaController } from './arena.controller';

@Module({
  imports: [AuthModule],
  controllers: [ArenaController],
})
export class ArenaModule {}
