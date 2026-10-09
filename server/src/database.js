import dotenv from 'dotenv';
import mongoose from 'mongoose';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

dotenv.config({ path: path.join(projectRoot, 'atlas-credentials.env') });

const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/seatpicker';
const databaseName = process.env.MONGODB_DATABASE || 'seatpicker';

export async function connectToDatabase() {
  if (process.env.USE_MEMORY_DB === 'true') {
    // Throwaway in-memory MongoDB for trying the app without installing anything; data is lost on exit.
    const { MongoMemoryServer } = await import('mongodb-memory-server');
    const memory = await MongoMemoryServer.create();
    return mongoose.connect(memory.getUri(), { dbName: databaseName });
  }
  return mongoose.connect(uri, { dbName: databaseName });
}
