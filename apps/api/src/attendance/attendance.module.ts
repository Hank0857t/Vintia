import { Module } from '@nestjs/common';
import { AttendanceController } from './attendance.controller';
import { AttendanceQrService } from './attendance-qr.service';
import { AttendanceScheduler } from './attendance.scheduler';
import { AttendanceService } from './attendance.service';

@Module({
  controllers: [AttendanceController],
  providers: [AttendanceService, AttendanceQrService, AttendanceScheduler],
  exports: [AttendanceService, AttendanceQrService],
})
export class AttendanceModule {}
