import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module';
import { AuthController } from './auth.controller';
import { AuthPrivacyContributor } from './auth.privacy';
import { AuthService } from './auth.service';
import { DemoSessionsController } from './demo-sessions.controller';

@Module({
  imports: [UsersModule],
  controllers: [AuthController, DemoSessionsController],
  providers: [AuthService, AuthPrivacyContributor],
})
export class AuthModule {}
