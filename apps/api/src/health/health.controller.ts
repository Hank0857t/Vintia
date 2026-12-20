import { Controller, Get } from '@nestjs/common';
import { Public } from '../common/decorators/public.decorator';

interface HealthResponse {
  status: 'ok';
  service: 'vintia-api';
  timestamp: string;
}

@Controller('health')
export class HealthController {
  @Public()
  @Get()
  check(): HealthResponse {
    return {
      status: 'ok',
      service: 'vintia-api',
      timestamp: new Date().toISOString(),
    };
  }
}
