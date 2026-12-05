// Shared seat validation (client + server). Seats are free text such as "Row E, Seat 12" or "E12",
// but they must look like a real seat: a short label that contains at least one number.
export const SEAT_MAX_LENGTH = 40;

export function normalizeSeat(value: string) {
  return value.trim().replace(/\s+/g, " ");
}

export function seatError(value: string): string | null {
  const seat = normalizeSeat(value);
  if (!seat) return "Please enter your row and seat number.";
  if (seat.length < 2) return "Seat looks too short. Example: Row E, Seat 12.";
  if (seat.length > SEAT_MAX_LENGTH) return `Seat must be ${SEAT_MAX_LENGTH} characters or fewer.`;
  if (!/\d/.test(seat)) return "Seat must include a number. Example: Row E, Seat 12.";
  if (!/^[\p{L}\p{N} ,.#/\-:]+$/u.test(seat)) return "Seat can only contain letters, numbers and , . # / - :";
  return null;
}
