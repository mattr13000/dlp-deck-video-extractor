# Backend

Follow the framework's layout. Give routes, configuration, middleware, request and response types, persistence and migrations clear homes. Keep business rules independent of HTTP details. A controller can keep related endpoints together.

For a reservation, the route decodes input, the domain checks availability and the storage layer enforces the write. Keep reusable access checks in the appropriate policy or middleware. Validate permissions on the server.

For changes to a shared contract, trace callers, error responses and stored data. Consider concurrent requests, repeated submissions, compatibility, partial failure and recovery. Keep credentials and private data out of logs and fixtures.
