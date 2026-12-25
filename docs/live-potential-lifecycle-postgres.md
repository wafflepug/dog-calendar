# Potential Stay creation, editing and removal

These three actions use the existing encrypted booking journal with their own epoch and storage flag. The booking sheet remains the compatibility projection. The owner can run verifyLivePotentialStaysPostgres before and after cutoverLivePotentialStaysPostgres. A pending Potential Stay receipt blocks cutover.

Run rollbackLivePotentialStaysToSheets to pause these actions under the booking lock, verify receipts, replay pending revisions and check the resulting rows before returning to Sheets. If a competing row differs, leave the pause in place and resolve the conflict before retrying. A completed deletion stays deleted. The confirmation and confirmed booking epochs are independent.

Run node --test tests/stable-stay-backend.test.js for the sample recovery and conflict checks.
