import mongoose from 'mongoose';
import { fileURLToPath } from 'node:url';
import { User, Hall, Show, ensureIndexes } from './models.js';
import { connectToDatabase } from './database.js';

export const SEED_LAYOUT = [
  'SSS_SSSSSX_SSS', // A  nearest the screen, A9 blocked
  'SSS_SSSSSS_SSS', // B
  'SSS_SSSSSS_SSS', // C
  'SSS_SSSSSS_SSS', // D  ideal row
  'SSS_SSSSSS_SSS', // E
  'SSS_SSSSSS_SSS', // F
];

// Creates users u1..u10 + admin, one hall (ideal row D) and two shows (6 pm, 9 pm)
// from a fresh database. Does nothing if data already exists.
export async function seedIfEmpty() {
  await ensureIndexes();
  if ((await User.estimatedDocumentCount()) > 0) return false;

  const users = Array.from({ length: 10 }, (_, i) => ({
    _id: `u${i + 1}`,
    name: `User ${i + 1}`,
    role: 'user',
    order: i + 1,
  }));
  users.push({ _id: 'admin', name: 'Admin', role: 'admin', order: 100 });
  await User.insertMany(users);

  const hall = await Hall.create({ name: 'Hall 1', rows: SEED_LAYOUT, idealRow: 'D' });

  const at = (hour) => {
    const d = new Date();
    d.setHours(hour, 0, 0, 0);
    return d;
  };
  await Show.create({ hall: hall._id, title: '6 pm show', startsAt: at(18) });
  await Show.create({ hall: hall._id, title: '9 pm show', startsAt: at(21) });
  return true;
}

// `npm run seed` (add --reset to wipe the database first)
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await connectToDatabase();
  if (process.argv.includes('--reset')) await mongoose.connection.dropDatabase();
  const created = await seedIfEmpty();
  console.log(created ? 'Seeded users, hall and two shows.' : 'Database already has data; nothing seeded.');
  await mongoose.disconnect();
}
