import mongoose from 'mongoose';

const { Schema } = mongoose;
const ObjectId = Schema.Types.ObjectId;

// Users are fixed ids (u1..u10, admin). No passwords.
const userSchema = new Schema({
  _id: { type: String },
  name: { type: String, required: true },
  role: { type: String, enum: ['user', 'admin'], default: 'user' },
  order: { type: Number, default: 0 },
});

// The layout is stored ONCE per hall. Seats belong to a show, not the hall.
const hallSchema = new Schema(
  {
    name: { type: String, required: true },
    rows: { type: [String], required: true }, // e.g. "SSS_SSSSSX_SSS"; row A first
    idealRow: { type: String, required: true }, // e.g. "D"
  },
  { timestamps: true }
);

const showSchema = new Schema(
  {
    hall: { type: ObjectId, ref: 'Hall', required: true },
    title: { type: String, required: true },
    startsAt: { type: Date, required: true },
  },
  { timestamps: true }
);

// A hold lives for 5 minutes on the SERVER clock. It is "active" while
// status === 'ACTIVE' and expiresAt > now. Nothing has to run for it to expire.
const holdSchema = new Schema(
  {
    show: { type: ObjectId, ref: 'Show', required: true, index: true },
    user: { type: String, ref: 'User', required: true, index: true },
    seats: { type: [String], required: true },
    status: {
      type: String,
      enum: ['ACTIVE', 'CONFIRMED', 'RELEASED', 'EXPIRED'],
      default: 'ACTIVE',
    },
    heldAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    booking: { type: ObjectId, ref: 'Booking' },
  },
  { timestamps: true }
);

const bookingSchema = new Schema(
  {
    show: { type: ObjectId, ref: 'Show', required: true, index: true },
    // unique: a hold can only ever produce ONE booking (safe retries)
    hold: { type: ObjectId, ref: 'Hold', required: true, unique: true },
    user: { type: String, ref: 'User', required: true, index: true },
    seats: { type: [String], required: true },
    status: { type: String, enum: ['CONFIRMED', 'CANCELLED'], default: 'CONFIRMED' },
    confirmedAt: { type: Date, required: true },
    cancelledAt: { type: Date },
  },
  { timestamps: true }
);

// One row per occupied seat per show. The UNIQUE index on (show, seat) is what
// makes "one seat, one winner" a database guarantee: if two users try to claim
// the same seat at the same moment, exactly one insert succeeds and the other
// fails with a duplicate-key error. Free seats simply have no row.
const seatClaimSchema = new Schema({
  show: { type: ObjectId, ref: 'Show', required: true },
  seat: { type: String, required: true },
  hold: { type: ObjectId, ref: 'Hold', required: true, index: true },
  booking: { type: ObjectId, ref: 'Booking', index: true },
  user: { type: String, required: true },
  kind: { type: String, enum: ['HELD', 'BOOKED'], required: true },
  expiresAt: { type: Date }, // only for HELD claims
});
seatClaimSchema.index({ show: 1, seat: 1 }, { unique: true });

export const User = mongoose.models.User || mongoose.model('User', userSchema);
export const Hall = mongoose.models.Hall || mongoose.model('Hall', hallSchema);
export const Show = mongoose.models.Show || mongoose.model('Show', showSchema);
export const Hold = mongoose.models.Hold || mongoose.model('Hold', holdSchema);
export const Booking = mongoose.models.Booking || mongoose.model('Booking', bookingSchema);
export const SeatClaim = mongoose.models.SeatClaim || mongoose.model('SeatClaim', seatClaimSchema);

// Make sure indexes (especially the unique ones) exist before serving traffic.
export async function ensureIndexes() {
  await Promise.all([User, Hall, Show, Hold, Booking, SeatClaim].map((m) => m.init()));
}
