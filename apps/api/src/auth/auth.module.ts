import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthController, AvatarImagesController } from './auth.controller';
import { AuthService } from './auth.service';

@Module({
  imports: [
    // Los secretos se pasan explícitamente en cada firma/verificación.
    JwtModule.register({ global: true }),
  ],
  controllers: [AuthController, AvatarImagesController],
  providers: [AuthService],
  exports: [AuthService],
})
export class AuthModule {}
