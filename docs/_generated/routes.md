# API Routes

*Auto-generated from server/routes/*

## /activity

| Method | Path |
|--------|------|
| GET | `/` |
| GET | `/recent` |
| GET | `/user/:userId` |
| GET | `/book/:book` |
| GET | `/section/:book/:chapter/:section` |
| GET | `/my` |
| GET | `/types` |

## /admin

| Method | Path |
|--------|------|
| GET | `/catalogue` |
| GET | `/catalogue/predefined` |
| POST | `/catalogue/sync` |
| POST | `/catalogue/add` |
| POST | `/books/register` |
| POST | `/books/:slug/fetch-source` |
| GET | `/books` |
| GET | `/books/data-status` |
| GET | `/books/:slug` |
| GET | `/books/:slug/chapters/:chapter` |
| POST | `/books/:slug/generate-data` |
| GET | `/users` |
| GET | `/users/roles` |
| GET | `/users/:id` |
| POST | `/users` |
| PUT | `/users/:id` |
| DELETE | `/users/:id` |
| POST | `/users/:id/books` |
| DELETE | `/users/:id/books/:bookSlug` |
| GET | `/users/:id/chapters` |
| POST | `/users/:id/chapters` |
| DELETE | `/users/:id/chapters/:book/:chapter` |
| GET | `/users/:id/licence-clause` |
| POST | `/users/:id/licence-clause` |
| DELETE | `/users/:id/licence-clause/:rowId` |
| GET | `/assignments/:book` |
| POST | `/assignments/:book/enforcement` |
| GET | `/books/:book/suggestion-view` |
| POST | `/books/:book/suggestion-view` |
| POST | `/assignments/:book/:chapter` |
| DELETE | `/assignments/:book/:chapter` |
| GET | `/migrate` |
| POST | `/migrate` |
| GET | `/validate-pipeline` |

## /analytics

| Method | Path |
|--------|------|
| GET | `/stats` |
| GET | `/recent` |
| GET | `/dashboard-data` |

## /apiMounts

*No routes found*

## /auth

| Method | Path |
|--------|------|
| GET | `/status` |
| GET | `/login` |
| GET | `/callback` |
| GET | `/me` |
| POST | `/logout` |
| GET | `/roles` |

## /book-glossary

| Method | Path |
|--------|------|
| GET | `/:book` |
| GET | `/:book/lookup` |
| GET | `/:book/history` |
| GET | `/:book/worklist` |
| POST | `/:book/exclusions` |
| POST | `/:book/exclusions/:id/undo` |
| POST | `/:book/entries` |
| POST | `/:book/entries/:conceptId/change` |
| POST | `/:book/entries/:conceptId/remove` |
| POST | `/:book/entries/:conceptId/inflections` |

## /books

| Method | Path |
|--------|------|
| GET | `/list` |
| GET | `/` |
| GET | `/:bookId` |
| GET | `/:bookId/chapters/:chapter` |
| GET | `/:bookId/download` |
| GET | `/:book/chapters/:chapter/faithful-count` |

## /feedback

| Method | Path |
|--------|------|
| GET | `/types` |
| POST | `/` |
| GET | `/` |
| GET | `/stats` |
| GET | `/open` |
| GET | `/:id` |
| POST | `/:id/status` |
| POST | `/:id/resolve` |
| POST | `/:id/priority` |
| POST | `/:id/assign` |
| POST | `/:id/respond` |

## /localization-editor

| Method | Path |
|--------|------|
| GET | `/settings/:book` |
| POST | `/settings/:book` |
| GET | `/review-queue/:book` |
| POST | `/loc-edit/:editId/approve` |
| POST | `/loc-edit/:editId/reject` |
| GET | `/:book/chapters` |
| GET | `/:book/:chapter` |
| GET | `/:book/:chapter/:moduleId` |
| POST | `/:book/:chapter/:moduleId/save` |
| POST | `/:book/:chapter/:moduleId/save-all` |
| GET | `/:book/:chapter/:moduleId/pending-edits` |
| GET | `/:book/:chapter/:moduleId/history` |
| GET | `/:book/:chapter/:moduleId/:segmentId/history` |
| GET | `/:book/:chapter/:moduleId/versions` |
| GET | `/:book/:chapter/:moduleId/versions/:version` |
| GET | `/:book/:chapter/:moduleId/version-history/:segmentId` |
| POST | `/:book/:chapter/:moduleId/restore/:version` |
| POST | `/:book/:chapter/:moduleId/log` |

## /my-work

| Method | Path |
|--------|------|
| GET | `/` |
| GET | `/today` |
| GET | `/chapters` |
| GET | `/summary` |

## /notifications

| Method | Path |
|--------|------|
| GET | `/` |
| GET | `/count` |
| POST | `/:id/read` |
| POST | `/read-all` |
| GET | `/preferences` |
| PUT | `/preferences` |

## /pipeline-status

| Method | Path |
|--------|------|
| GET | `/:bookSlug/:chapterNum` |
| POST | `/:bookSlug/:chapterNum/advance` |
| POST | `/:bookSlug/:chapterNum/revert` |
| POST | `/:bookSlug/:chapterNum/lock` |
| DELETE | `/:bookSlug/:chapterNum/lock` |

## /pipeline

| Method | Path |
|--------|------|
| POST | `/inject` |
| POST | `/render` |
| POST | `/run` |
| GET | `/jobs` |
| GET | `/jobs/:jobId` |

## /profile

| Method | Path |
|--------|------|
| GET | `/` |
| PUT | `/` |

## /publication

| Method | Path |
|--------|------|
| GET | `/:bookSlug/:chapterNum/status` |
| GET | `/:bookSlug/:chapterNum/readiness` |
| GET | `/:bookSlug/:chapterNum/modules` |
| POST | `/:bookSlug/:chapterNum/mt-preview` |
| POST | `/:bookSlug/:chapterNum/faithful` |
| POST | `/:bookSlug/:chapterNum/localized` |
| GET | `/:bookSlug/overview` |

## /research

| Method | Path |
|--------|------|
| GET | `/consent` |
| POST | `/consent` |
| POST | `/consent/withdraw` |
| POST | `/session` |
| POST | `/ticks` |

## /sections

| Method | Path |
|--------|------|
| GET | `/:sectionId` |
| GET | `/:book/:chapter` |
| POST | `/:sectionId/assign-reviewer` |
| POST | `/:sectionId/assign-localizer` |
| POST | `/:sectionId/status` |
| POST | `/:sectionId/submit-review` |
| POST | `/:sectionId/approve-review` |
| POST | `/:sectionId/request-changes` |

## /segment-editor

| Method | Path |
|--------|------|
| GET | `/terminology/lookup` |
| GET | `/concordance` |
| GET | `/reviews/:reviewId` |
| GET | `/edit/:editId/comments` |
| GET | `/:book/chapters` |
| GET | `/:book/:chapter` |
| GET | `/:book/:chapter/repetition-report` |
| GET | `/:book/:chapter/:moduleId` |
| POST | `/:book/:chapter/:moduleId/fable-comparison-opened` |
| POST | `/:book/:chapter/:moduleId/edit` |
| POST | `/:book/:chapter/:moduleId/suggestions/reject` |
| GET | `/:book/:chapter/:moduleId/figures` |
| GET | `/:book/:chapter/:moduleId/figures/:basename/image` |
| POST | `/:book/:chapter/:moduleId/figures/:basename/block` |
| POST | `/:book/:chapter/:moduleId/figures/:basename/state` |
| POST | `/:book/:chapter/:moduleId/accept` |
| POST | `/acceptance/:id/revoke` |
| DELETE | `/edit/:editId` |
| POST | `/:book/:chapter/:moduleId/done` |
| GET | `/reviews` |
| GET | `/review-list` |
| GET | `/review-queue` |
| POST | `/edit/:editId/approve` |
| POST | `/:book/:chapter/:moduleId/approve-edits` |
| POST | `/edit/:editId/reject` |
| POST | `/edit/:editId/discuss` |
| POST | `/edit/:editId/unapprove` |
| POST | `/edit/:editId/return-to-pending` |
| POST | `/reviews/:reviewId/complete` |
| POST | `/edit/:editId/comment` |
| GET | `/:book/:chapter/:moduleId/terms` |
| GET | `/:book/:chapter/:moduleId/repetitions` |
| GET | `/:book/:chapter/:moduleId/propagation-preview` |
| POST | `/:book/:chapter/:moduleId/propagate` |
| GET | `/:book/:chapter/:moduleId/terminology-report` |
| GET | `/:book/:chapter/:moduleId/stats` |
| GET | `/:book/:chapter/:moduleId/apply-status` |
| POST | `/:book/:chapter/:moduleId/apply` |
| POST | `/:book/:chapter/:moduleId/apply-and-render` |
| GET | `/:book/:chapter/:moduleId/versions` |
| GET | `/:book/:chapter/:moduleId/versions/:version` |
| POST | `/:book/:chapter/:moduleId/restore/:version` |
| GET | `/:book/:chapter/:moduleId/segment-history/:segmentId` |
| GET | `/:book/:chapter/:moduleId/preview` |
| GET | `/:book/:chapter/:moduleId/preview/media/:name` |

## /status

| Method | Path |
|--------|------|
| GET | `/dashboard` |
| GET | `/activity/timeline` |
| GET | `/activity/types` |
| GET | `/analytics` |
| GET | `/meeting-agenda` |
| GET | `/:book/editorial-progress` |
| GET | `/:book` |
| GET | `/:book/summary` |
| GET | `/:book/:chapter` |
| GET | `/:book/:chapter/sections` |
| GET | `/:book/scan` |
| POST | `/:book/sync` |
| POST | `/:book/:chapter/sync` |

## /suggestions

| Method | Path |
|--------|------|
| POST | `/scan/:sectionId` |
| POST | `/scan-book/:bookSlug` |
| GET | `/patterns` |
| GET | `/:sectionId` |
| GET | `/:sectionId/stats` |
| POST | `/:id/accept` |
| POST | `/:id/reject` |
| POST | `/:id/modify` |
| POST | `/:sectionId/bulk` |
| POST | `/:sectionId/sync-log` |

## /terminology

| Method | Path |
|--------|------|
| GET | `/` |
| GET | `/lookup` |
| GET | `/stats` |
| GET | `/review-queue` |
| GET | `/review-queue/counts` |
| GET | `/subjects` |
| GET | `/categories` |
| GET | `/export` |
| GET | `/added-terms/export` |
| POST | `/mine` |
| GET | `/mined-candidates` |
| POST | `/mined-candidates/:id/dismiss` |
| POST | `/mined-candidates/:id/promote` |
| GET | `/:id` |
| POST | `/` |
| PUT | `/:id` |
| DELETE | `/:id` |
| POST | `/:headwordId/translations` |
| PUT | `/translations/:id` |
| DELETE | `/translations/:id` |
| POST | `/translations/batch-approve` |
| POST | `/translations/:id/reject` |
| POST | `/translations/:id/approve` |
| POST | `/translations/:id/dispute` |
| POST | `/:id/discuss` |
| POST | `/import/csv` |
| POST | `/import/glossary` |
| POST | `/import/excel` |
| POST | `/import/key-terms` |
| POST | `/import/existing-glossary` |

## /tm

| Method | Path |
|--------|------|
| GET | `/export` |

## /views

| Method | Path |
|--------|------|
| GET | `/` |
| GET | `/login` |
| GET | `/editor` |
| GET | `/progress` |
| GET | `/terminology` |
| GET | `/reviews` |
| GET | `/localization` |
| GET | `/book-glossary` |
| GET | `/library` |
| GET | `/admin` |
| GET | `/assignments` |
| GET | `/profile` |
| GET | `/research` |
| GET | `/feedback` |
| GET | `/my-work` |
| GET | `/segment-editor` |
| GET | `/status` |
| GET | `/review-queue` |
| GET | `/localization-editor` |
| GET | `/localization-review` |
| GET | `/books` |
| GET | `/books/:bookId` |
| GET | `/chapter` |
| GET | `/images` |
| GET | `/admin/users` |
| GET | `/admin/books` |
| GET | `/admin/feedback` |
| GET | `/analytics` |
| GET | `/workflow` |
| GET | `/dashboard` |
| GET | `/pipeline` |
| GET | `/pipeline/:bookSlug/:chapterNum` |
| GET | `/issues` |
| GET | `/for-teachers` |

