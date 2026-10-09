import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { seedIfEmpty } from './seed.js';
import { connectToDatabase } from './database.js';

const PORT = process.env.PORT || 4000;

await connectToDatabase();
console.log('Connected to MongoDB');
if (await seedIfEmpty()) console.log('Fresh database: seeded users, hall and two shows');

const app = createApp();

// If the React app has been built (npm run build in /client), serve it from here too.
const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../client/dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.listen(PORT, () => console.log(`Seat picker API on http://localhost:${PORT}`));
