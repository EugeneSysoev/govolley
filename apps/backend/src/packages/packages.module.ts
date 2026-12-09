import {
  Body,
  Controller,
  Get,
  Module,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { ActivatePackageSchema } from '@govolley/shared-types';
import { z } from 'zod';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { TrainingManagerGuard } from '../auth/guards/training-manager.guard.js';
import { validate } from '../common/utils/validate.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { PackagesService } from './packages.service.js';

const id = z.coerce.number().int().positive().max(2147483647);
@Controller('packages')
@UseGuards(JwtAuthGuard)
class PackagesController {
  constructor(private readonly packages: PackagesService) {}

  @Get('me')
  mine(@Req() req: Request & { user: Express.User }) {
    return this.packages.list(req.user.id, false);
  }

  @Get('students')
  @UseGuards(TrainingManagerGuard)
  students() {
    return this.packages.students();
  }

  @Get('students/:id')
  @UseGuards(TrainingManagerGuard)
  list(@Param('id') student: string) {
    return this.packages.list(validate(id, student), true);
  }

  @Post('students/:id')
  @UseGuards(TrainingManagerGuard)
  activate(
    @Req() req: Request & { user: Express.User },
    @Param('id') student: string,
    @Body() body: unknown,
  ) {
    return this.packages.activate(
      req.user.id,
      validate(id, student),
      validate(ActivatePackageSchema, body),
    );
  }
}

@Module({
  imports: [PrismaModule],
  providers: [PackagesService],
  controllers: [PackagesController],
})
export class PackagesModule {}
