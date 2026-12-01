<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Invoices queued while Profact does not answer, and the version of each
 * versioned service a hotel uses.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('invoices', function (Blueprint $table) {
            $table->unsignedSmallInteger('attempts')->default(0)->after('status');
            $table->string('last_error')->nullable()->after('attempts');
        });

        Schema::table('hotels', function (Blueprint $table) {
            // { "overview": 1, "reports": 2 }; a missing service uses its latest version.
            $table->json('service_versions')->nullable()->after('restaurant_api_key');
        });

        Schema::table('reports', function (Blueprint $table) {
            $table->unsignedTinyInteger('version')->default(1)->after('to');
        });

        // Hotels that already existed keep the version they were using.
        DB::table('hotels')->update(['service_versions' => json_encode(['overview' => 1, 'reports' => 1])]);
    }

    public function down(): void
    {
        Schema::table('reports', fn (Blueprint $table) => $table->dropColumn('version'));
        Schema::table('hotels', fn (Blueprint $table) => $table->dropColumn('service_versions'));
        Schema::table('invoices', fn (Blueprint $table) => $table->dropColumn(['attempts', 'last_error']));
    }
};
