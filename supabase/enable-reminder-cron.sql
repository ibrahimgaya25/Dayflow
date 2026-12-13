-- Run in the DayFlow project's SQL editor after deploying the function
-- and storing the signing keys and dayflow_cron_secret in Vault.
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule('dayflow-dispatch-reminders', '* * * * *', $job$
  select net.http_post(
    url := 'https://sbcksexbtqkvhrrmggym.supabase.co/functions/v1/dayflow-reminders/dispatch',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-DayFlow-Cron', (select decrypted_secret from vault.decrypted_secrets where name = 'dayflow_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
$job$);
