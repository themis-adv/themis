import { Controller, Get } from '@nestjs/common';
import { Public } from './common/auth-context';
import { DbService } from './common/db.service';

@Controller('health')
export class HealthController {
  constructor(private db: DbService) {}

  @Public() @Get()
  async health() {
    await this.db.raw.$queryRaw`SELECT 1`;
    return { status: 'ok', time: new Date().toISOString() };
  }
}
