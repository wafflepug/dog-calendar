# Live Meet & Greet writes

The create, update, delete and update_meet_greet_schedule actions use a separate encrypted booking journal epoch. Existing appointments without IDs require a unique match. The journal stores the original row and intended result, including contact details, source and notes. Calendar moves retain notes. A successful projection verifies the saved row before recording a receipt.

After deployment run verifyLiveMeetGreetsPostgres, cutoverLiveMeetGreetsPostgres and verifyLiveMeetGreetsPostgres again in the owner editor. To return to Sheets run rollbackLiveMeetGreetsToSheets. The booking lock protects replay. A conflict leaves Meet & Greet writes paused. Check the conflicting row before retrying. The final revision of each appointment is verified before switching. The scope excludes completion status and all other booking operations.

Run node --test tests/stable-stay-backend.test.js tests/meet-greet-reschedule.test.js for the sample recovery checks.
