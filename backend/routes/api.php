<?php

use App\Http\Controllers\Api\AppointmentController;
use App\Http\Controllers\Api\AccountController;
use App\Http\Controllers\Api\ContractController;
use App\Http\Controllers\Api\AuthController;
use App\Http\Controllers\Api\BookingController;
use App\Http\Controllers\Api\CustomerController;
use App\Http\Controllers\Api\DashboardController;
use App\Http\Controllers\Api\ExpenseController;
use App\Http\Controllers\Api\FundController;
use App\Http\Controllers\Api\ReportController;
use App\Http\Controllers\Api\VehicleController;
use App\Http\Controllers\Api\PartnerController;
use App\Http\Controllers\Api\PushSubscriptionController;
use App\Http\Controllers\Api\FleetSettingController;
use App\Http\Controllers\Api\AuditLogController;
use App\Http\Controllers\Api\RentalOperationsController;
use App\Http\Controllers\Api\SecurityDepositController;
use App\Http\Controllers\Api\DeveloperPayoutController;
use App\Http\Controllers\Api\PayMongoController;
use App\Http\Controllers\Api\AddonController;
use App\Http\Middleware\EnsureRole;
use Illuminate\Support\Facades\Route;

Route::post('/auth/login', [AuthController::class, 'login']);
Route::post('/auth/oauth/exchange', [\App\Http\Controllers\Api\OAuthController::class, 'exchange']);
Route::post('/auth/oauth/pending-phone', [\App\Http\Controllers\Api\OAuthController::class, 'sendPendingPhone'])->middleware('throttle:3,1');
Route::post('/auth/oauth/complete-pending', [\App\Http\Controllers\Api\OAuthController::class, 'completePending'])->middleware('throttle:10,1');
Route::post('/payments/paymongo/webhook', [PayMongoController::class, 'webhook']);
Route::post('/auth/register', [AuthController::class, 'register']);
Route::post('/auth/host/activate', [AuthController::class, 'activateHost']);
Route::post('/auth/resend-verification', [AuthController::class, 'resendVerificationForEmail'])->middleware('throttle:6,1');
Route::get('/vehicles', [VehicleController::class, 'index']);
Route::get('/vehicles/featured', [VehicleController::class, 'featured']);
Route::get('/vehicles/availability', [VehicleController::class, 'available']);
Route::get('/addons', [AddonController::class, 'index']);
Route::get('/legal-settings', [FleetSettingController::class, 'legal']);
Route::middleware(['auth:sanctum', EnsureRole::class.':owner,co_owner,it_management'])
    ->get('/vehicles/locations', [VehicleController::class, 'fleetLocations']);
Route::get('/vehicles/{vehicle}/availability', [VehicleController::class, 'availability']);
Route::get('/vehicles/{vehicle}/booked-dates', [VehicleController::class, 'bookedDates']);
Route::get('/vehicles/{vehicle}', [VehicleController::class, 'show']);

Route::middleware('auth:sanctum')->group(function () {
    Route::get('/auth/user', [AuthController::class, 'user']);
    Route::get('/auth/profile', [AuthController::class, 'profile']);
    Route::patch('/auth/profile', [AuthController::class, 'updateProfile']);
    Route::middleware(EnsureRole::class.':owner,co_owner,it_management,staff')->post('/auth/phone/send', [AuthController::class, 'sendPhoneVerification'])->middleware('throttle:3,1');
    Route::middleware(EnsureRole::class.':owner,co_owner,it_management,staff')->post('/auth/phone/verify', [AuthController::class, 'verifyPhone'])->middleware('throttle:10,1');
    Route::post('/auth/password', [AuthController::class, 'changePassword']);
    Route::get('/auth/oauth/accounts', [\App\Http\Controllers\Api\OAuthController::class, 'linkedAccounts']);
    Route::post('/auth/oauth/link/{provider}', [\App\Http\Controllers\Api\OAuthController::class, 'prepareLink']);
    Route::delete('/auth/oauth/accounts/{socialAccount}', [\App\Http\Controllers\Api\OAuthController::class, 'unlink']);
    Route::post('/auth/email-verification', [AuthController::class, 'resendVerification']);
    Route::get('/push/config', [PushSubscriptionController::class, 'config']);
    Route::post('/push/subscriptions', [PushSubscriptionController::class, 'store']);
    Route::delete('/push/subscriptions', [PushSubscriptionController::class, 'destroy']);
    Route::get('/fleet-settings', [FleetSettingController::class, 'show']);
    Route::middleware(EnsureRole::class.':owner,co_owner,it_management,staff')->apiResource('discount-codes', \App\Http\Controllers\Api\DiscountCodeController::class)->except(['show']);
    Route::middleware(EnsureRole::class.':owner,co_owner,it_management')->get('/vehicles/{vehicle}/location', [VehicleController::class, 'location']);
    Route::get('/dashboard', [DashboardController::class, 'index']);
    Route::middleware(EnsureRole::class.':owner,co_owner,it_management,staff')
        ->get('/developer-payouts', [DeveloperPayoutController::class, 'index']);
    Route::middleware(EnsureRole::class.':owner,co_owner,it_management,staff')
        ->get('/rental-operations', [RentalOperationsController::class, 'index']);
    Route::middleware(EnsureRole::class.':owner,co_owner,it_management')->get('/audit-logs', [AuditLogController::class, 'index']);
    Route::post('/auth/logout', [AuthController::class, 'logout']);
    Route::middleware(EnsureRole::class.':host')->prefix('host')->group(function () {
        Route::get('/dashboard', [\App\Http\Controllers\Api\HostController::class, 'dashboard']);
        Route::get('/bookings', [\App\Http\Controllers\Api\HostController::class, 'bookings']);
        Route::get('/rentals', [\App\Http\Controllers\Api\HostController::class, 'rentals']);
        Route::get('/vehicles/{vehicle}/location', [\App\Http\Controllers\Api\HostController::class, 'vehicleLocation']);
        Route::patch('/vehicles/{vehicle}/status', [\App\Http\Controllers\Api\HostController::class, 'updateVehicleStatus']);
    });
    Route::middleware(EnsureRole::class.':owner,co_owner,it_management,staff')->group(function () {
        Route::patch('/host-contracts/{booking}', [\App\Http\Controllers\Api\HostContractController::class, 'update']);
        Route::post('/host-contracts/{booking}/publish', [\App\Http\Controllers\Api\HostContractController::class, 'publish']);
        Route::post('/host-contracts/{booking}/revoke', [\App\Http\Controllers\Api\HostContractController::class, 'revoke']);
        Route::delete('/host-contracts/{booking}/images/{image}', [\App\Http\Controllers\Api\HostContractController::class, 'deleteImage']);
    });
    Route::middleware(EnsureRole::class.':owner,it_management')->group(function () {
        Route::apiResource('vehicles', VehicleController::class)->except(['index', 'show']);
        Route::post('/vehicles/{vehicle}/image', [VehicleController::class, 'uploadImage']);
        Route::post('/vehicles/{vehicle}/gallery-image', [VehicleController::class, 'uploadGalleryImage']);
        Route::delete('/vehicles/{vehicle}/gallery-image/{imageType}', [VehicleController::class, 'deleteGalleryImage']);
        Route::post('/vehicles/{vehicle}/restore', [VehicleController::class, 'restore']);
        Route::apiResource('partners', PartnerController::class);
        Route::post('/partners/{partner}/provision', [PartnerController::class, 'provision']);
        Route::get('/partner-account-candidates', [PartnerController::class, 'accountCandidates']);
        Route::post('/partners/{partner}/send-invitation', [PartnerController::class, 'sendInvitation']);
        Route::post('/partners/{partner}/revoke-access', [PartnerController::class, 'revoke']);
        Route::post('/partners/{partner}/reactivate-access', [PartnerController::class, 'reactivate']);
        Route::post('/partners/{partner}/vehicle-contracts', [\App\Http\Controllers\Api\PartnerVehicleContractController::class, 'store']);
        Route::patch('/partner-vehicle-contracts/{partnerVehicleContract}', [\App\Http\Controllers\Api\PartnerVehicleContractController::class, 'update']);
        Route::post('/partners/{partner}/contract-documents', [\App\Http\Controllers\Api\PartnerContractDocumentController::class, 'store']);
        Route::delete('/partners/{partner}/contract-documents/{partnerContractDocument}', [\App\Http\Controllers\Api\PartnerContractDocumentController::class, 'destroy']);
        Route::get('/partners/{partner}/earnings', [PartnerController::class, 'earnings']);
        Route::post('/partners/{partner}/earnings', [PartnerController::class, 'storeEarning']);
        Route::patch('/partner-earnings/{partnerEarning}', [PartnerController::class, 'updateEarning']);
        Route::get('/partners/{partner}/payouts', [PartnerController::class, 'payouts']);
        Route::post('/partners/{partner}/payouts', [PartnerController::class, 'storePayout']);
        Route::patch('/partner-payouts/{partnerPayout}', [PartnerController::class, 'updatePayout']);
        Route::post('/partners/{partner}/payout-methods', [PartnerController::class, 'storePayoutMethod']);
        Route::patch('/partner-payout-methods/{partnerPayoutMethod}', [PartnerController::class, 'updatePayoutMethod']);
        Route::delete('/partner-payout-methods/{partnerPayoutMethod}', [PartnerController::class, 'destroyPayoutMethod']);
        Route::put('/fleet-settings', [FleetSettingController::class, 'update']);
    });
    Route::middleware(EnsureRole::class.':owner,co_owner,it_management')->apiResource('addons', AddonController::class)->except(['index', 'show']);
    Route::middleware(EnsureRole::class.':owner,co_owner,it_management')->group(function () {
        Route::post('/customers/{customer}/ip-block', [CustomerController::class, 'blockIp']);
        Route::delete('/customers/{customer}/ip-block', [CustomerController::class, 'unblockIp']);
        Route::post('/customers/{customer}/purge-bookings', [CustomerController::class, 'purgeBookings']);
    });
    Route::get('/customers/summary', [CustomerController::class, 'summary']);
    Route::apiResource('customers', CustomerController::class);
    Route::post('/customers/{customer}/restore', [CustomerController::class, 'restore']);
    Route::middleware(EnsureRole::class.':customer,host')->get('/customer/profile', [CustomerController::class, 'profile']);
    Route::middleware(EnsureRole::class.':customer,host')->patch('/customer/social-profile', [CustomerController::class, 'updateSocialProfile']);
    Route::middleware(EnsureRole::class.':customer')->post('/customer/onboarding', [CustomerController::class, 'completeOnboarding']);
    Route::middleware(EnsureRole::class.':customer')->post('/customer/onboarding/phone/send', [CustomerController::class, 'sendPhoneVerification'])->middleware('throttle:3,1');
    Route::middleware(EnsureRole::class.':customer')->post('/customer/onboarding/phone/verify', [CustomerController::class, 'verifyPhone'])->middleware('throttle:10,1');
    Route::middleware(EnsureRole::class.':customer')->post('/customer/onboarding/attachments', [CustomerController::class, 'uploadOnboardingAttachments']);
    Route::get('/accounts', [AccountController::class, 'index']);
    Route::middleware(EnsureRole::class.':owner,co_owner,it_management')->apiResource('accounts', AccountController::class)->only(['store', 'update', 'destroy']);
    Route::delete('/customers/{customer}/attachments/{attachment}', [CustomerController::class, 'destroyAttachment']);
    Route::post('/bookings/{booking}/settle', [BookingController::class, 'settle']);
    Route::post('/bookings/{booking}/refund', [BookingController::class, 'refund']);
    Route::get('/refunds/outstanding', [BookingController::class, 'outstandingRefunds']);
    Route::middleware(EnsureRole::class.':owner,co_owner,it_management,staff')
        ->get('/security-deposits/outstanding', [SecurityDepositController::class, 'outstanding']);
    Route::post('/bookings/security-deposits/return-all', [BookingController::class, 'returnAllSecurityDeposits']);
    Route::post('/bookings/{booking}/security-deposit/return', [BookingController::class, 'returnSecurityDeposit']);
    Route::middleware(EnsureRole::class.':owner,co_owner,it_management,staff')->post('/bookings/{booking}/claim', [BookingController::class, 'claim']);
    Route::middleware(EnsureRole::class.':owner,co_owner,it_management,staff')->post('/bookings/{booking}/extensions/undo', [BookingController::class, 'undoExtension']);
    Route::apiResource('bookings', BookingController::class);
    Route::post('/bookings/{booking}/return-photos', [BookingController::class, 'storeReturnPhotos']);
    Route::delete('/bookings/{booking}/return-photos/{photo}', [BookingController::class, 'destroyReturnPhoto']);
    Route::get('/bookings/{booking}/invoice', [BookingController::class, 'invoice']);
    Route::middleware(EnsureRole::class.':customer,host')->prefix('customer/booking-requests')->group(function () {
        Route::get('/', [BookingController::class, 'customerIndex']);
        Route::post('/discount-preview', [BookingController::class, 'customerDiscountPreview']);
        Route::post('/', [BookingController::class, 'customerStore'])
            ->middleware(['blocked.ip:bookings', 'throttle:customer-booking-submissions']);
        Route::get('/{booking}', [BookingController::class, 'customerShow']);
        Route::post('/{booking}/payment', [BookingController::class, 'customerPayment']);
    });
    Route::apiResource('contracts', ContractController::class)->only(['index', 'store', 'show', 'update', 'destroy']);
    Route::apiResource('expenses', ExpenseController::class)->only(['index', 'store', 'update', 'destroy']);
    Route::apiResource('funds', FundController::class)->only(['index', 'store', 'update', 'destroy']);
    Route::post('/fund-transfers', [FundController::class, 'transfer']);
    Route::post('/funds/{fund}/transactions', [FundController::class, 'storeTransaction']);
    Route::patch('/fund-transactions/{transaction}', [FundController::class, 'updateTransaction']);
    Route::delete('/fund-transactions/{transaction}', [FundController::class, 'destroyTransaction']);
    Route::apiResource('appointments', AppointmentController::class);
    Route::middleware(EnsureRole::class.':owner,co_owner,it_management')->prefix('reports')->group(function () {
        Route::get('/revenue', [ReportController::class, 'revenue']);
        Route::get('/vehicle-revenue', [ReportController::class, 'vehicleRevenue']);
        Route::get('/utilization', [ReportController::class, 'utilization']);
        Route::get('/income-flow', [ReportController::class, 'incomeFlow']);
    });
});
