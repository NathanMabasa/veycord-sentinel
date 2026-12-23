<?php

namespace App\Listeners;

use Illuminate\Auth\Events\Failed;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;

/**
 * Tells Veycord that a sign-in failed. It sends the time and your app's name, never who tried to sign in.
 *
 * Do not add ShouldQueue: Laravel's Failed event holds the password that was typed, and a queue would store it.
 */
class ReportFailedSignIn
{
    public function handle(Failed $event): void
    {
        $url = (string) config('services.veycord.url');
        $key = (string) config('services.veycord.key');
        $app = (string) config('services.veycord.app');
        if ($url === '' || $key === '' || $app === '') {
            return;
        }
        // The key travels with the request, so it must be encrypted. Only your own computer may use plain HTTP.
        if (! preg_match('#^(https://|http://(localhost|127\.0\.0\.1)(:\d+)?(/|$))#i', $url)) {
            Log::warning('VEYCORD_URL must start with https://');

            return;
        }
        try {
            $response = Http::withToken($key)->withoutRedirecting()->connectTimeout(2)->timeout(3)
                ->post(rtrim($url, '/').'/api/collector/v1/events', ['events' => [[
                    'eventId' => (string) Str::uuid(),
                    'timestamp' => gmdate('Y-m-d\TH:i:s\Z'),
                    'event' => 'A sign-in attempt failed',
                    'source' => $app,
                    'host' => $app,
                    'severity' => 'medium',
                    'outcome' => 'failure',
                    'attributes' => ['category' => 'authentication', 'action' => 'login_failed'],
                ]]]);
            if (! $response->successful()) {
                Log::warning('Veycord did not accept the event ('.$response->status().')');
            }
        } catch (\Throwable $error) {
            Log::warning('Veycord could not be reached: '.get_class($error));
        }
    }
}
