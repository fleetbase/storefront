<?php

namespace Fleetbase\Storefront\Console\Commands;

use Fleetbase\FleetOps\Models\Order;
use Fleetbase\Storefront\Http\Controllers\v1\CheckoutController;
use Fleetbase\Storefront\Models\Checkout;
use Illuminate\Console\Command;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;
use Stripe\PaymentIntent;

class RecoverPaidCheckouts extends Command
{
    /**
     * The name and signature of the console command.
     *
     * @var string
     */
    protected $signature = 'storefront:recover-paid-checkouts
        {--days=7 : Only checkouts updated in the last N days}
        {--grace=5 : Minutes after the payment in which the order is left to the app}
        {--force : Also ask again about checkouts that are otherwise asked about once an hour}
        {--dry-run : Only list what would be done}';

    /**
     * The console command description.
     *
     * @var string
     */
    protected $description = 'Create the order of Stripe checkouts that were paid but never captured by the app (Stripe has no callback here)';

    /**
     * Execute the console command.
     *
     * @return int
     */
    public function handle()
    {
        $days   = max(1, (int) $this->option('days'));
        $grace  = max(0, (int) $this->option('grace'));
        $dryRun = (bool) $this->option('dry-run');
        $all    = $dryRun || $this->option('force');
        $counts = ['created' => 0, 'failed' => 0];

        Checkout::whereNotNull('stripe_payment_intent_id')
            ->whereNull('order_uuid')
            ->where('captured', false)
            ->whereBetween('updated_at', [now()->subDays($days), now()->subMinutes($grace)])
            ->chunkById(100, function ($checkouts) use ($grace, $dryRun, $all, &$counts) {
                foreach ($checkouts as $checkout) {
                    $askedKey = 'storefront:recover-paid-checkouts:' . $checkout->uuid;
                    if (!$all && Cache::has($askedKey)) {
                        continue;
                    }

                    $outcome = $this->recover($checkout, $grace, $dryRun);
                    if (isset($counts[$outcome])) {
                        $counts[$outcome]++;
                    }

                    // Most checkouts here are abandoned. New ones are asked about on every run,
                    // older ones and failures once an hour.
                    if (!$dryRun && ($outcome === 'failed' || $checkout->updated_at->lt(now()->subHours(3)))) {
                        Cache::put($askedKey, 1, now()->addHour());
                    }
                }
            });

        $this->info(($dryRun ? 'Would create ' : 'Created ') . $counts['created'] . ' order(s); ' . $counts['failed'] . ' paid checkout(s) need attention.');

        return 0;
    }

    /**
     * Create the checkout's order if Stripe says it was paid.
     *
     * @return string `created`, `failed` (paid, but no order could be made) or `skipped`
     */
    protected function recover(Checkout $checkout, int $grace, bool $dryRun): string
    {
        try {
            $payment = PaymentIntent::retrieve(
                ['id' => $checkout->stripe_payment_intent_id, 'expand' => ['latest_charge']],
                ['api_key' => data_get($checkout->gateway, 'config.secret_key')]
            );
        } catch (\Throwable $e) {
            // Whether it was paid is unknown: Stripe is down, or the gateway or its key is gone.
            Log::warning('[CHECKOUT RECOVERY]: Unable to ask Stripe about a checkout without an order', [...$this->details($checkout), 'exception' => get_class($e)]);

            return 'skipped';
        }

        $charge = $payment->latest_charge;
        if ($payment->status !== 'succeeded' || data_get($charge, 'amount_refunded', 0) > 0) {
            return 'skipped';
        }

        // The checkout may be much older than its payment, so the grace period runs from the charge.
        $paidAt = data_get($charge, 'created');
        if ($paidAt && Carbon::createFromTimestamp($paidAt)->gt(now()->subMinutes($grace))) {
            return 'skipped';
        }

        if (data_get($charge, 'disputed')) {
            return $this->needsAttention($checkout, 'the payment is disputed');
        }

        // A capture that stopped halfway can leave an order the checkout doesn't know about.
        $existing = Order::withoutGlobalScopes()
            ->whereNull('deleted_at')
            ->where('created_at', '>=', $checkout->created_at)
            ->where('meta->checkout_id', $checkout->public_id)
            ->value('public_id');
        if ($existing) {
            return $this->needsAttention($checkout, 'order ' . $existing . ' was made for it but is not linked to it');
        }

        if ($dryRun) {
            $this->line('Would create the order of ' . $checkout->public_id . ' (' . $checkout->stripe_payment_intent_id . ', ' . $checkout->amount . ' ' . $checkout->currency . ')');

            return 'created';
        }

        try {
            $order = app(CheckoutController::class)->createOrderForPaidStripeCheckout($checkout);
        } catch (\Throwable $e) {
            return $this->needsAttention($checkout, $e->getMessage());
        }

        // A step after the order was made may have failed: the checkout still has its order.
        if (!$order && !$checkout->refresh()->order_uuid) {
            return $this->needsAttention($checkout, 'the capture made no order; see the [ORDER CREATION] entry logged just before');
        }

        Log::warning('[CHECKOUT RECOVERY]: Created the order of a paid checkout the app never captured', [...$this->details($checkout), 'order_uuid' => $checkout->order_uuid]);
        $this->line('Created the order of ' . $checkout->public_id);

        return 'created';
    }

    /**
     * Report a customer who paid and has no order.
     */
    protected function needsAttention(Checkout $checkout, string $reason): string
    {
        Log::error('[CHECKOUT RECOVERY]: A customer paid but has no order: ' . $reason, $this->details($checkout));
        $this->error('Paid without an order: ' . $checkout->public_id . ' (' . $checkout->stripe_payment_intent_id . '): ' . $reason);

        return 'failed';
    }

    protected function details(Checkout $checkout): array
    {
        return [
            'checkout_id'       => $checkout->public_id,
            'payment_intent_id' => $checkout->stripe_payment_intent_id,
            'company_uuid'      => $checkout->company_uuid,
            'amount'            => $checkout->amount,
            'currency'          => $checkout->currency,
        ];
    }
}
