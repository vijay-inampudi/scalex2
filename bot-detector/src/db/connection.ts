/**
 * MongoDB Connection Manager
 *
 * Single connection instance reused across the app.
 * Call connect() once at server startup; the connection stays open.
 *
 * Connection string format for local MongoDB Compass:
 *   mongodb://localhost:27017/bot_detection
 *
 * For MongoDB Atlas:
 *   mongodb+srv://<user>:<password>@<cluster>.mongodb.net/bot_detection
 *
 * Configure via environment variable MONGODB_URI (see .env.example).
 */

import mongoose from "mongoose";

let isConnected = false;

export async function connectDB(uri?: string): Promise<void> {
  if (isConnected) return;

  const connectionString =
    uri || process.env.MONGODB_URI || "mongodb://localhost:27017/bot_detection";

  try {
    await mongoose.connect(connectionString, {
      // Keep connection alive
      serverSelectionTimeoutMS: 5000,
      socketTimeoutMS: 45000,
    });

    isConnected = true;
    console.log(`[DB] Connected to MongoDB: ${maskUri(connectionString)}`);

    mongoose.connection.on("disconnected", () => {
      isConnected = false;
      console.warn("[DB] MongoDB disconnected");
    });

    mongoose.connection.on("error", (err) => {
      console.error("[DB] MongoDB connection error:", err);
      isConnected = false;
    });
  } catch (err) {
    console.error("[DB] Failed to connect to MongoDB:", err);
    // Don't crash the server — fingerprinting will degrade gracefully
    // Classification falls back to 'unknown' when DB is unavailable
  }
}

export async function disconnectDB(): Promise<void> {
  if (!isConnected) return;
  await mongoose.disconnect();
  isConnected = false;
}

export function isDBConnected(): boolean {
  return isConnected && mongoose.connection.readyState === 1;
}

/** Masks password in URI for safe logging */
function maskUri(uri: string): string {
  return uri.replace(/:([^:@]+)@/, ":****@");
}
