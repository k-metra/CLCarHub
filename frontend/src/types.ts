export type VehicleImage = { id: number; path: string; url: string; image_type?: string | null }
export const vehicleTypes = ["sedan", "motorcycle", "auv", "crossover", "mpv", "pickup", "suv", "van", "hatchback"] as const
export type VehicleType = (typeof vehicleTypes)[number]
export const vehicleTypeLabels: Record<VehicleType, string> = { sedan: "Sedan", motorcycle: "Motorcycle", auv: "AUV", crossover: "Crossover", mpv: "MPV", pickup: "Pickup", suv: "SUV", van: "Van", hatchback: "Hatchback" }
export type VehicleRecord = { id: number; name: string; brand: string; model: string; year: number; color: string; type: VehicleType; transmission: string; fuel_type: string; plate_number: string; seats: number; daily_rate: string; outside_laguna_rate?: string | null; twelve_hour_rate?: string | null; mileage_limit?: number | null; hour_extension_rate?: string | null; carwash_fee?: string | null; security_deposit_fee?: string; delivery_rate_per_km?: string | null; garage_location?: "cabuyao" | "calamba" | null; description?: string | null; status: string; ownership?: string; partner_id?: number; partner?: PartnerRecord; coding_day?: string | null; is_coding_today?: boolean; aika_device_id?: string | null; images?: VehicleImage[] }
export type AddonPricingTier = { from_day: number; to_day: number | null; price: string | number; billing: "one_time" | "per_day" }
export type AddonRecord = { id: number; name: string; description: string; image_url?: string | null; vehicle_types: VehicleType[]; pricing_tiers: AddonPricingTier[]; is_rental: boolean; stock?: number | null; rental_quantity?: number | null; status: "available" | "unavailable" | "out_of_stock" }
export type FleetGpsLocation = { vehicle_id: number; device_id: string; name: string; plate_number: string; status: string; image_url?: string | null; latitude: number; longitude: number; speed: number | null; position_time: string | null; fetched_at: string; is_gps?: boolean; is_stopped?: boolean; battery?: number | null }
export type FaqItem = { question: string; answer: string }
export type FleetSettings = { reservation_fee: string; reservation_fee_deductible: boolean; booking_sms_numbers: string[]; default_hour_extension_rate: string | null; full_day_extension_threshold_hours: number; late_return_grace_period_minutes: number; gps_refresh_interval_seconds: number; default_delivery_rate_per_km: string; garage_location_name: string | null; garage_location_address: string | null; garage_location_latitude: number | null; garage_location_longitude: number | null; cabuyao_garage_location_name: string | null; cabuyao_garage_location_address: string | null; cabuyao_garage_location_latitude: number | null; cabuyao_garage_location_longitude: number | null; terms_and_conditions: string | null; privacy_policy: string | null; discount_structures: DiscountStructure[]; faqs: FaqItem[] }
export type DiscountMilestone = { days: number; discount_percent: number }
export type DiscountStructure = { name: string; vehicle_types: string[]; milestones: DiscountMilestone[] }
export type PartnerRecord = { id: number; name: string; first_name?: string | null; middle_name?: string | null; last_name?: string | null; email: string; contact_number: string; vehicles_stored_at_garage?: boolean; address: string; commission_based_on: string; commission_type: string; commission_value: string; vehicles_count?: number; host_access_status?: string; user?: { id: number; name: string; email: string; role: string; status: string; email_verified_at?: string | null; last_login_at?: string | null } | null }
export type PaymentRecord = { id: number; amount: string; notes?: string; paid_at: string; payment_method?: string | null; status?: string; provider?: string | null; provider_reference?: string | null; fund_id?: number | null; fund?: FundRecord | null }
export type BookingStatusHistory = { id: number; from_status: string | null; to_status: string; reason?: string | null; created_at: string; user?: { name?: string } }
export type BookingExtensionHistory = { id: number; previous_return_at: string; new_return_at: string; previous_extension_fees: string; new_extension_fees: string; previous_extension_pricing_applied: boolean; previous_extension_pricing_mode?: "hourly" | "twelve_hour" | null; extension_pricing_mode?: "hourly" | "twelve_hour" | null; created_at: string; undone_at?: string | null; creator?: { name?: string } | null }
export type BookingReturnPhoto = { id: number; url: string; stage?: "handover" | "return" | string; media_type?: "image" | "video"; label?: string | null; created_at?: string }
export type BookingRefund = { id: number; amount: string; method: string; reason: string; refunded_at: string; fund?: { id: number; name: string } | null }
export type CustomerAttachment = { id: number; category: string; path: string; url: string }
export type CustomerProfileRecord = { id: number; name: string; first_name?: string | null; middle_name?: string | null; last_name?: string | null; date_of_birth?: string | null; username?: string | null; email?: string | null; phone?: string | null; phone_verified_at?: string | null; archived_at?: string | null; address?: string | null; license_number?: string | null; license_expiry?: string | null; identification_information?: string | null; notes?: string | null; attachments?: CustomerAttachment[]; user?: { id: number; name: string; first_name?: string | null; middle_name?: string | null; last_name?: string | null; date_of_birth?: string | null; username?: string | null; email?: string | null; email_verified_at?: string | null } | null }
export type BookingAddon = { id: number; name: string; quantity: number; total: number; billing_label: string; is_rental: boolean }
export type BookingContract = { id: number; status: string; special_terms?: string | null; options?: Record<string, unknown> | null; host_details?: { rate?: number | string | null } | null; host_contract_images?: string[]; host_view_published?: boolean };
export type BookingRecord = { id: number; reference: string; created_at?: string; pickup_at: string; return_at: string; actual_return_at?: string | null; status: string; status_reason?: string | null; payment_method?: 'cash_on_pickup' | 'cash_on_delivery' | string | null; pickup_garage?: 'cabuyao' | 'calamba' | string | null; payment_status?: string; loyalty_reward?: boolean; total_amount: string; balance?: number; refundable_amount?: number; general_refundable_amount?: number; rfid_refund_credit?: string | number; rfid_refund_remaining?: number; addons?: BookingAddon[]; rental_amount?: string; rental_discount?: string; rental_rate?: string | null; additional_charges?: string; discount?: string; discount_percent_override?: string | null; deposit?: string; security_deposit_type?: 'cash' | 'asset'; security_deposit_asset?: string | null; security_deposit_returned_at?: string | null; assigned_to_user_id?: number | null; assigned_to?: { id: number; name: string; phone?: string | null }; destination?: string; destination_province?: string; destination_city?: string; destination_zone?: string; delivery_address?: string; delivery_distance_km?: string | null; delivery_rate_per_km?: string | null; delivery_rate_override?: string | null; delivery_fee?: string | null; custom_delivery_fee?: string | null; delivery_latitude?: string | null; delivery_longitude?: string | null; return_address?: string; return_latitude?: string | null; return_longitude?: string | null; return_distance_km?: string | null; return_pickup_fee?: string | null; notes?: string; fuel_charge?: string; rfid_charge?: string; damage_fees?: string; car_wash_fees?: string; extension_fees?: string; extension_pricing_applied?: boolean; extension_pricing_mode?: "hourly" | "twelve_hour" | null; handover_easytrip?: string | null; handover_autosweep?: string | null; handover_fuel_bars?: number | null; return_easytrip?: string | null; return_autosweep?: string | null; return_fuel_bars?: number | null; customer?: CustomerProfileRecord; creator?: { id: number; name?: string; role?: string }; vehicle?: VehicleRecord; payments?: PaymentRecord[]; refunds?: BookingRefund[]; contract?: BookingContract | null; returnPhotos?: BookingReturnPhoto[]; return_photos?: BookingReturnPhoto[]; statusHistory?: BookingStatusHistory[]; status_history?: BookingStatusHistory[]; extensionHistory?: BookingExtensionHistory[]; extension_history?: BookingExtensionHistory[] }
export type Paginated<T> = {
  data: T[];
  total: number;
  current_page?: number;
  last_page?: number;
  per_page?: number;
  from?: number | null;
  to?: number | null;
}
export type DeveloperPayoutBooking = {
  id: number;
  reference: string;
  status: string;
  created_at: string;
  customer: Pick<CustomerProfileRecord, "id" | "name"> | null;
  vehicle: Pick<VehicleRecord, "id" | "name" | "brand" | "model"> | null;
  creator: { id: number; name: string; role: string } | null;
}
export type DeveloperPayoutResult = {
  from: string;
  to: string;
  rate_per_booking: number;
  eligible_count: number;
  total_payable: number;
  creator_missing_count: number;
  status_counts: Record<string, number>;
  bookings: Paginated<DeveloperPayoutBooking>;
}
export type ExpenseRecord = { id: number; category: 'unit-related' | 'general'; vehicle_id?: number | null; vehicle?: VehicleRecord | null; fund_id?: number | null; fund?: FundRecord | null; expense_type?: string | null; spent_at: string; description: string; amount: string }
export type FundRecord = { id: number; name: string; type: string; account_name?: string | null; account_number?: string | null; qr_code_url?: string | null; opening_balance: string; balance: number; notes?: string | null; transactions_count?: number }
export type FundTransactionRecord = { id: number; fund_id: number; fund?: FundRecord; payment?: PaymentRecord | null; transfer_reference?: string | null; type: 'inflow' | 'outflow'; transacted_at: string; amount: string; description: string; notes?: string | null }
