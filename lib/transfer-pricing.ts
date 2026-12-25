import { multiplyPrice } from "@/lib/booking-quantity";

export const TRANSFER_ROUND_TRIP_MULTIPLIER = 1.8;

export const TRANSFER_VEHICLE_TYPES = {
  sedan: { label: "Sedan", capacity: "1-3 passengers", maxPassengers: 3, multiplier: 1 },
  suv: { label: "SUV", capacity: "1-5 passengers", maxPassengers: 5, multiplier: 1.4 },
  minivan: { label: "Minivan", capacity: "1-7 passengers", maxPassengers: 7, multiplier: 1.7 },
  luxury: { label: "Luxury", capacity: "1-3 passengers", maxPassengers: 3, multiplier: 2.2 },
} as const;

export type TransferVehicleType = keyof typeof TRANSFER_VEHICLE_TYPES;

export function isTransferVehicleType(value: unknown): value is TransferVehicleType {
  return typeof value === "string" && Object.hasOwn(TRANSFER_VEHICLE_TYPES, value);
}

/** The chosen car if everyone fits in it, otherwise the cheapest one with enough seats; null when there is none. */
export function transferVehicleFor(passengers: number, chosen: TransferVehicleType): TransferVehicleType | null {
  if (TRANSFER_VEHICLE_TYPES[chosen].maxPassengers >= passengers) return chosen;
  return (Object.keys(TRANSFER_VEHICLE_TYPES) as TransferVehicleType[]).find(type => TRANSFER_VEHICLE_TYPES[type].maxPassengers >= passengers) ?? null;
}

export function calculateTransferUnitPrice(basePrice: number, vehicleType: TransferVehicleType, roundTrip: boolean) {
  return multiplyPrice(basePrice, TRANSFER_VEHICLE_TYPES[vehicleType].multiplier * (roundTrip ? TRANSFER_ROUND_TRIP_MULTIPLIER : 1));
}
