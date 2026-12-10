import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { SequelizeModule } from '@nestjs/sequelize';
import { User, Room, Participant } from '@callneo/database';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { AuthModule } from './auth/auth.module.js';
import { RoomModule } from './rooms/room.module.js';
import { MediasoupModule  } from './mediasoup/mediasoup.module.js';
import { CallModule } from './call/call.module.js';
import { CaptionsModule } from './captions/captions.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: ['.env', '../.env'] }),
    SequelizeModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const uri = config.getOrThrow<string>('DATABASE_URL');
        // Neon (and other hosted Postgres) requires SSL; local Postgres does not.
        const useSsl = /sslmode=require|neon\.tech/.test(uri);
        return {
          dialect: 'postgres' as const,
          uri,
          models: [User, Room, Participant],
          synchronize: false, // migrations own the schema
          logging: false,
          dialectOptions: useSsl ? { ssl: { require: true, rejectUnauthorized: true } } : {},
        };
      },
    }),
    AuthModule, // auth lives here now
    RoomModule,
    MediasoupModule,
    CaptionsModule,
    CallModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}