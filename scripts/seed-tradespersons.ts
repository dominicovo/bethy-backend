import { NestFactory } from '@nestjs/core';
import { getModelToken } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AppModule } from '../src/app.module';
import {
  Tradesperson,
  TradespersonDocument,
} from '../src/modules/maintenance/schemas/tradesperson.schema';
import { MaintenanceCategory } from '../src/modules/maintenance/schemas/maintenance-request.schema';

const ROSTER = [
  {
    name: 'Dave Plumb',
    specialty: 'Pipe repair & installation',
    category: MaintenanceCategory.PLUMBING,
    rating: 4.8,
    phone: '+44 7700 900001',
    platform: 'FixNetwork',
  },
  {
    name: 'Elena Sparks',
    specialty: 'Wiring & fault diagnostics',
    category: MaintenanceCategory.ELECTRICAL,
    rating: 4.9,
    phone: '+44 7700 900002',
    platform: 'FixNetwork',
  },
  {
    name: 'Tom Coolman',
    specialty: 'HVAC servicing',
    category: MaintenanceCategory.HVAC,
    rating: 4.6,
    phone: '+44 7700 900003',
    platform: 'FixNetwork',
  },
  {
    name: 'Priya Fixit',
    specialty: 'Appliance repair',
    category: MaintenanceCategory.APPLIANCE,
    rating: 4.7,
    phone: '+44 7700 900004',
    platform: 'FixNetwork',
  },
  {
    name: 'Marcus Stone',
    specialty: 'Structural & masonry',
    category: MaintenanceCategory.STRUCTURAL,
    rating: 4.5,
    phone: '+44 7700 900005',
    platform: 'FixNetwork',
  },
  {
    name: 'Nina Pestaway',
    specialty: 'Pest control & prevention',
    category: MaintenanceCategory.PEST_CONTROL,
    rating: 4.8,
    phone: '+44 7700 900006',
    platform: 'FixNetwork',
  },
  {
    name: 'Sam Allrounder',
    specialty: 'General handyman',
    category: MaintenanceCategory.GENERAL,
    rating: 4.4,
    phone: '+44 7700 900007',
    platform: 'FixNetwork',
  },
];

async function seed() {
  const app = await NestFactory.createApplicationContext(AppModule);
  const model = app.get<Model<TradespersonDocument>>(
    getModelToken(Tradesperson.name),
  );

  for (const entry of ROSTER) {
    await model.updateOne({ name: entry.name }, { $set: entry }, { upsert: true }).exec();
  }

  console.log(`Seeded ${ROSTER.length} tradespersons.`);
  await app.close();
}

seed();
