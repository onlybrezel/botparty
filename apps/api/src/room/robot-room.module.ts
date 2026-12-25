import { Module } from '@nestjs/common';
import { LiveRobotsModule } from '../gateway/live-robots';
import { QueueModule } from '../queue/queue.module';
import { RobotsModule } from '../robots/robots.module';
import { RobotRoomController } from './robot-room.controller';
import { RobotRoomService } from './robot-room.service';

@Module({
  imports: [LiveRobotsModule, QueueModule, RobotsModule],
  controllers: [RobotRoomController],
  providers: [RobotRoomService],
})
export class RobotRoomModule {}
