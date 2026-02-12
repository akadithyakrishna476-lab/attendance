# Todo System Migration Guide

This guide explains how to migrate from the old flat `todos` collection to the new department/year-based collection structure.

## Overview

The new todo system uses separate collections for each department and year combination:
- **Old**: Single `todos` collection
- **New**: `todo_<DEPARTMENT>_<YEAR>_details` (e.g., `todo_IT_2024_details`)

## Prerequisites

1. **Firebase Admin SDK**: Install firebase-admin
   ```bash
   npm install firebase-admin --save-dev
   ```

2. **Service Account Key**: Download your Firebase service account key
   - Go to Firebase Console → Project Settings → Service Accounts
   - Click "Generate New Private Key"
   - Save as `serviceAccountKey.json` in the project root
   - **IMPORTANT**: Add `serviceAccountKey.json` to `.gitignore`

## Migration Steps

### Step 1: Dry Run (Recommended)

First, run a dry run to preview the migration without making changes:

```bash
node scripts/migrateTodos.js --dry-run
```

This will:
- Show how many todos will be migrated
- Display which collections will be created
- List any todos that cannot be migrated (missing data)
- **NOT make any changes to your database**

### Step 2: Backup Your Data

Before running the actual migration, backup your Firestore database:

1. Go to Firebase Console → Firestore Database
2. Click "Import/Export" → "Export"
3. Choose a Cloud Storage bucket
4. Export the entire database

### Step 3: Run Migration

Once you're satisfied with the dry run results, run the actual migration:

```bash
node scripts/migrateTodos.js
```

This will:
- Migrate all todos to new collections
- Preserve all existing data
- Add `staffAdvisors` array to each todo
- Keep the old `todos` collection intact

### Step 4: Verify Migration

After migration, verify that:

1. **New collections exist**: Check Firestore Console for `todo_*_*_details` collections
2. **Data is correct**: Spot-check a few todos in the new collections
3. **App works**: Test the app with the new structure
4. **Old data intact**: Verify old `todos` collection still exists

### Step 5: Delete Old Collection (Optional)

Once you've verified everything works, you can delete the old collection:

```bash
node scripts/migrateTodos.js --delete-old
```

**WARNING**: This will permanently delete the old `todos` collection. Only do this after thorough testing!

## Migration Script Options

| Option | Description |
|--------|-------------|
| `--dry-run` | Preview migration without making changes |
| `--delete-old` | Delete old `todos` collection after successful migration |

## Troubleshooting

### Error: "Missing department or year"

Some todos may be missing `assignedDept`/`department` or `assignedYear`/`joiningYear` fields. These todos will be skipped. You can:

1. Manually fix the data in Firestore
2. Re-run the migration
3. Or manually migrate these todos

### Error: "Failed to fetch advisor"

If the script cannot fetch advisor data, it will use a default "Staff Advisor" name. This won't affect functionality.

### Error: "Permission denied"

Ensure your service account key has the necessary permissions:
- Cloud Datastore User
- Firebase Admin

## Rollback Plan

If something goes wrong:

1. **Stop the app** to prevent new data from being written
2. **Restore from backup** using Firebase Console → Import/Export → Import
3. **Revert code changes** to use the old collection structure
4. **Redeploy** the previous version

## Post-Migration

After successful migration:

1. **Update Firestore Rules**: Deploy the new security rules from `firestore.rules`
   ```bash
   firebase deploy --only firestore:rules
   ```

2. **Monitor**: Watch for any errors in Firebase Console → Firestore → Logs

3. **Clean up**: After a week of successful operation, you can safely delete the old `todos` collection

## Support

If you encounter issues:
1. Check the migration script output for specific error messages
2. Verify your service account key is correct
3. Ensure you have the latest version of firebase-admin
4. Check Firestore security rules are not blocking the migration
