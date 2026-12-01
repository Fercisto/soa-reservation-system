<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class ServiceVersionTest extends TestCase
{
    use RefreshDatabase;

    public function test_hotel_on_an_old_version_is_told_to_upgrade(): void
    {
        $hotel = $this->hotel();
        $hotel->update(['service_versions' => ['overview' => 1, 'reports' => 1]]);
        $admin = $this->admin($hotel);

        $this->actingAs($admin)
            ->getJson('/api/hotel')
            ->assertJsonPath('versioned_services.0.service', 'overview')
            ->assertJsonPath('versioned_services.0.version', 1)
            ->assertJsonPath('versioned_services.0.latest', 2)
            ->assertJsonPath('versioned_services.0.deprecated', true);

        $this->actingAs($admin)
            ->getJson('/api/admin/summary')
            ->assertJsonPath('version', 1)
            ->assertJsonPath('trend', null);

        $this->actingAs($admin)
            ->putJson('/api/hotel/service-versions', ['service' => 'overview', 'version' => 2])
            ->assertOk()
            ->assertJsonPath('versioned_services.0.version', 2)
            ->assertJsonPath('versioned_services.0.deprecated', false)
            ->assertJsonPath('versioned_services.1.version', 1);

        $this->actingAs($admin)
            ->getJson('/api/admin/summary')
            ->assertJsonPath('version', 2)
            ->assertJsonCount(7, 'trend');

        $this->actingAs($admin)
            ->putJson('/api/hotel/service-versions', ['service' => 'overview', 'version' => 9])
            ->assertStatus(422);
    }

    public function test_new_hotels_use_the_latest_versions(): void
    {
        $hotel = $this->makeHotel('gold');

        $this->assertSame(2, $hotel->serviceVersion('reports'));
        $this->assertFalse(collect($hotel->versioned_services)->contains('deprecated', true));
    }

    public function test_reports_v2_compare_with_the_previous_period(): void
    {
        $hotel = $this->hotel();
        $admin = $this->admin($hotel);
        $hotel->rooms()->create(['number' => '1', 'type' => 'doble', 'price' => 500, 'capacity' => 2]);
        $period = ['from' => now()->toDateString(), 'to' => now()->addDays(6)->toDateString()];

        $hotel->update(['service_versions' => ['reports' => 1]]);
        $this->actingAs($admin)->postJson('/api/reports', $period)
            ->assertCreated()
            ->assertJsonPath('version', 1)
            ->assertJsonMissingPath('data.comparison');

        $hotel->update(['service_versions' => ['reports' => 2]]);
        $admin->refresh();
        $id = $this->actingAs($admin)->postJson('/api/reports', $period)
            ->assertCreated()
            ->assertJsonPath('version', 2)
            ->assertJsonPath('data.previous_period.to', now()->subDay()->toDateString())
            ->assertJsonStructure(['data' => ['comparison' => ['occupancy' => ['current', 'previous', 'change']], 'top_rooms']])
            ->json('id');

        $this->actingAs($admin)->get("/api/reports/{$id}/pdf")->assertOk();
    }
}
