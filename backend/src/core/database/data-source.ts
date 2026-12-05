import { DataSource } from 'typeorm';
import { installPgTypeParsers } from './pg-types';

/** TypeORM connection only; schema is owned by explicit SQL migrations (synchronize is always false). */
export function createDataSource(url: string, poolMax = 10): DataSource {
  installPgTypeParsers();
  return new DataSource({
    type: 'postgres',
    url,
    synchronize: false,
    migrationsRun: false,
    entities: [],
    extra: { max: poolMax, application_name: 'liwa-backend' },
  });
}
