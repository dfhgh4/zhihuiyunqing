process.env.DATABASE_URL =
  "postgres://k12:k12_dev_password@localhost:55432/k12_test";
process.env.DATABASE_URL_RUNTIME =
  "postgres://k12_app:k12_app_dev_password@localhost:55432/k12_test";
process.env.DATABASE_URL_CONTENT =
  "postgres://k12_content:k12_content_dev_password@localhost:55432/k12_test";
process.env.NODE_ENV = "test";
