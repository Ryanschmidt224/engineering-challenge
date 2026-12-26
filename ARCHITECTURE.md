# Building Schmidt architecture

The current application uses Cloudflare Workers, D1 records for projects, parts, production, Workshop and Lessons Learned, and R2 accounts, immutable files and backups. There is one owner account boundary and one current project engine. The retired R2 project application and its UI/API controllers have been removed.

See [the codebase guide](docs/CODEBASE_GUIDE.md), [current status](docs/STATUS.md), [request-scoped initialization](docs/REQUEST_SCOPED_INITIALIZATION.md) and [whole-site backup](docs/SITE_DATA_BACKUP.md). Historical plans are under `docs/history/` and dated reports; they do not describe current runtime ownership.
