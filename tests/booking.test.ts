import { beforeEach, describe, expect, test } from "bun:test";
import { resetDatabase } from "../src/db";
import { seedDemo } from "../src/seed";
import { roomTypes } from "../src/repo";
import {
  BookingError,
  cancelBooking,
  changeBooking,
  checkAvailability,
  confirmBooking,
  createHold,
  occupancy,
  setClosedUnits,
} from "../src/booking";
import { addDays, today } from "../src/lib/util";

let pid: number;
const d1 = addDays(today(), 3);
const d3 = addDays(today(), 5);

beforeEach(() => {
  resetDatabase(":memory:");
  pid = seedDemo({ atNumber: "+254711000000", ownerPhone: "0722000000" });
});

const lake = () => roomTypes.forProperty(pid).find((r) => r.name === "Lake View Cottage")!;

describe("booking engine", () => {
  test("lists available room types with prices", () => {
    const rooms = checkAvailability(pid, d1, d3, 2);
    expect(rooms.length).toBe(3);
    expect(rooms.find((r) => r.name === "Lake View Cottage")!.total_for_one_unit).toBe(15000);
  });

  test("holds block inventory and confirm keeps it", () => {
    const room = lake();
    const a = createHold({ propertyId: pid, roomTypeId: room.id, guestName: "Amina", guestPhone: "0712345678", checkIn: d1, checkOut: d3, guests: 2 });
    expect(a.status).toBe("held");
    expect(a.guest_phone).toBe("+254712345678");
    expect(a.deposit).toBe(4500);
    createHold({ propertyId: pid, roomTypeId: room.id, guestName: "Brian", guestPhone: "0711111111", checkIn: d1, checkOut: d3 });
    expect(() =>
      createHold({ propertyId: pid, roomTypeId: room.id, guestName: "Chao", guestPhone: "0700000000", checkIn: d1, checkOut: d3 }),
    ).toThrow(BookingError);
    expect(confirmBooking(a.id).status).toBe("confirmed");
    expect(checkAvailability(pid, d1, d3).find((r) => r.room_type_id === room.id)).toBeUndefined();
  });

  test("owner closures remove rooms from sale", () => {
    const room = lake();
    setClosedUnits(room.id, d1, 2);
    expect(checkAvailability(pid, d1, d3).find((r) => r.room_type_id === room.id)).toBeUndefined();
    expect(occupancy(pid, d1).find((o) => o.room.id === room.id)!.closed).toBe(2);
    setClosedUnits(room.id, d1, 0);
    expect(checkAvailability(pid, d1, d3).find((r) => r.room_type_id === room.id)!.available_units).toBe(2);
  });

  test("change re-prices and cancel frees the room", () => {
    const room = lake();
    const b = confirmBooking(
      createHold({ propertyId: pid, roomTypeId: room.id, guestName: "Amina", guestPhone: "0712345678", checkIn: d1, checkOut: d3 }).id,
    );
    const moved = changeBooking(b.id, { checkOut: addDays(d3, 1) });
    expect(moved.nights).toBe(3);
    expect(moved.total).toBe(22500);
    expect(cancelBooking(b.id).status).toBe("cancelled");
  });

  test("rejects capacity overflow and past dates", () => {
    const room = lake();
    expect(() =>
      createHold({ propertyId: pid, roomTypeId: room.id, guestName: "A", guestPhone: "0712345678", checkIn: d1, checkOut: d3, guests: 4 }),
    ).toThrow(/sleeps 2/);
    expect(() => checkAvailability(pid, addDays(today(), -2), today())).toThrow(/past/);
  });
});
