import { Global, Module } from '@nestjs/common';
import { PersonalDataRegistry } from './personal-data.registry';

@Global()
@Module({ providers: [PersonalDataRegistry], exports: [PersonalDataRegistry] })
export class PrivacyModule {}
