import "package:flutter/material.dart";
import "package:flutter/services.dart";
import "package:geolocator/geolocator.dart";
import "package:intl/intl.dart";
import "package:supabase_flutter/supabase_flutter.dart";
import "package:url_launcher/url_launcher.dart";
import "package:flowguard_plumbing/core/api_client.dart";
import "package:flowguard_plumbing/core/app_state_badges.dart";
import "package:flowguard_plumbing/core/google_services.dart";
import "package:flowguard_plumbing/core/presence_service.dart";
import "package:flowguard_plumbing/core/supabase_config.dart";
import "package:flowguard_plumbing/features/plumber/plumber_job_detail_page.dart";
import "package:flowguard_plumbing/features/shared/notifications_sheet.dart";
import "package:flowguard_plumbing/features/shared/profile_and_edit_pages.dart";
import "package:flowguard_plumbing/features/shared/ticket_chat_view.dart";
import "package:flowguard_plumbing/models/flowguard_models.dart";
import "package:flowguard_plumbing/theme/app_theme.dart";

const String _kFlowGuardSupportPhone = "+2348063298575";

class PlumberShell extends StatefulWidget {
  final User user;

  const PlumberShell({super.key, required this.user});

  @override
  State<PlumberShell> createState() => _PlumberShellState();
}

class _PlumberShellState extends State<PlumberShell> {
  int _tabIndex = 0;
  String _jobFilter = "all"; // all | active | completed
  bool _loading = true;
  bool _isAvailable = false;
  String _gpsStatus = "GPS off";
  String _plumberName = "Technician";
  String? _plumberId;
  String? _plumberPhone;
  String? _avatarUrl;
  String? _address;
  String? _bankName;
  String? _accountNumber;
  String? _accountName;
  String _verificationStatus = "approved";
  double _rating = 5.0;
  double _verifiedEarnings = 0;
  List<ServiceRequestItem> _jobs = [];
  Map<String, String> _tripStates = {};
  List<Map<String, dynamic>> _earningsLedger = [];
  String? _loadError;

  @override
  void initState() {
    super.initState();
    _loadPlumberData();
  }

  Future<void> _loadPlumberData() async {
    setState(() {
      _loading = true;
      _loadError = null;
    });
    try {
      final client = SupabaseConfig.client;
      final initialResults = await Future.wait([
        FlowGuardApiClient.fetchProfile(role: "plumber"),
        FlowGuardApiClient.fetchPaymentsAndBank(role: "plumber"),
      ]);
      final profileResp = initialResults[0];
      final payData = initialResults[1] ?? <String, dynamic>{};
      final row = profileResp?["profile"] as Map<String, dynamic>?;

      if (row != null) {
        _plumberId = row["id"]?.toString();
        _plumberName = row["full_name"]?.toString() ?? "Technician";
        _plumberPhone = row["phone"]?.toString();
        _address = (row["address"] ?? row["residential_location"])?.toString();
        _avatarUrl = row["avatar_url"]?.toString();
        _bankName = row["bank_name"]?.toString();
        _accountNumber = row["account_number"]?.toString();
        _accountName = row["account_name"]?.toString();
        _isAvailable = row["is_available"] == true;
        _verificationStatus =
            row["verification_status"]?.toString() ?? "approved";
        final parsedRating = (row["rating"] as num?)?.toDouble();
        if (parsedRating != null && parsedRating > 0) {
          _rating = parsedRating;
        }
      } else {
        final plumberRows = await client
            .from("plumbers")
            .select(
              "id, full_name, phone, residential_location, avatar_url, is_available, verification_status, rating",
            )
            .eq("auth_user_id", widget.user.id)
            .limit(1);
        if (plumberRows.isNotEmpty) {
          final fallback = plumberRows.first;
          _plumberId = fallback["id"]?.toString();
          _plumberName = fallback["full_name"]?.toString() ?? "Technician";
          _plumberPhone = fallback["phone"]?.toString();
          _address = fallback["residential_location"]?.toString();
          _avatarUrl = fallback["avatar_url"]?.toString();
          _isAvailable = fallback["is_available"] == true;
          _verificationStatus =
              fallback["verification_status"]?.toString() ?? "approved";
          final parsedRating = (fallback["rating"] as num?)?.toDouble();
          if (parsedRating != null && parsedRating > 0) {
            _rating = parsedRating;
          }
        }
      }

      final jobList = <ServiceRequestItem>[];
      final tripMap = <String, String>{};
      final ledger = <Map<String, dynamic>>[];
      double earningsTotal = 0;

      if (_plumberId != null) {
        final rows = await client
            .from("service_requests")
            .select()
            .eq("assigned_plumber_id", _plumberId!)
            .order("created_at", ascending: false);

        final reqIds = <String>[];
        for (final r in rows) {
          if (r["deleted_at"] != null) continue;
          final item = ServiceRequestItem.fromJson(r);
          jobList.add(item);
          reqIds.add(item.id);
        }

        if (reqIds.isNotEmpty) {
          final histRows = await client
              .from("request_history")
              .select("request_id, action, created_at")
              .inFilter("request_id", reqIds)
              .order("created_at", ascending: true);
          final grouped = <String, List<dynamic>>{};
          for (final h in histRows) {
            final rid = (h["request_id"] ?? "").toString();
            grouped.putIfAbsent(rid, () => []).add(h);
          }
          for (final j in jobList) {
            tripMap[j.id] = _deriveTripState(grouped[j.id] ?? const []);
          }
        }

        final rawPayments = payData["payments"] as List? ?? [];
        for (final p in rawPayments) {
          if (p is! Map<String, dynamic>) continue;
          final payable = (p["plumber_payable"] as num?)?.toDouble() ??
              (p["total_payment"] as num?)?.toDouble() ??
              0;
          final payStatus = (p["verification_status"] ?? "").toString();
          final verified = payStatus == "verified" || payStatus == "confirmed";
          if (verified) {
            earningsTotal += payable;
          }
          ledger.add({
            "ticket": (p["ticket_number"] ?? "").toString(),
            "amount": payable,
            "approved": verified,
            "created_at": (p["created_at"] ?? "").toString(),
          });
        }
      }

      if (mounted) {
        setState(() {
          _jobs = jobList;
          _tripStates = tripMap;
          _earningsLedger = ledger;
          _verifiedEarnings = earningsTotal;
          _loading = false;
          _loadError = null;
        });
      }
      if (_plumberId != null && _plumberId!.isNotEmpty) {
        PresenceService.instance.start(role: "plumber", actorId: _plumberId!);
      }
      await _checkGpsStatus();
    } catch (_) {
      if (mounted) {
        setState(() {
          _loading = false;
          _loadError = "Unable to load technician data. Check your connection.";
        });
      }
    }
  }

  String _deriveTripState(List<dynamic> history) {
    for (int i = history.length - 1; i >= 0; i--) {
      final item = history[i];
      if (item is Map) {
        final action = (item["action"] ?? item["event"] ?? "").toString();
        if (action == "arrived") return "arrived";
        if (action == "trip_started") return "on_the_way";
        if (action == "trip_cancelled") return "idle";
      }
    }
    return "idle";
  }

  Future<void> _checkGpsStatus() async {
    if (!_isAvailable && _jobs.every((j) => !j.isActive)) {
      if (mounted) setState(() => _gpsStatus = "GPS off");
      return;
    }
    var permission = await Geolocator.checkPermission();
    if (permission == LocationPermission.denied) {
      permission = await Geolocator.requestPermission();
    }
    if (permission == LocationPermission.denied ||
        permission == LocationPermission.deniedForever) {
      if (mounted) setState(() => _gpsStatus = "Permission required");
      return;
    }
    final enabled = await Geolocator.isLocationServiceEnabled();
    if (!enabled) {
      if (mounted) setState(() => _gpsStatus = "Location unavailable");
      return;
    }
    if (mounted) setState(() => _gpsStatus = "Location active");
  }

  Future<void> _toggleDuty() async {
    if (_plumberId == null) return;
    final next = !_isAvailable;
    setState(() => _isAvailable = next);
    try {
      await SupabaseConfig.client
          .from("plumbers")
          .update({"is_available": next})
          .eq("id", _plumberId!);
      if (!next) {
        await FlowGuardApiClient.stopLiveLocation().catchError((_) {});
      }
      await _checkGpsStatus();
    } catch (_) {
      if (mounted) {
        setState(() => _isAvailable = !next);
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text("Could not update duty status.")),
        );
      }
    }
  }

  void _openJobDetail(ServiceRequestItem job) {
    Navigator.of(context).push(
      MaterialPageRoute(
        builder: (_) => PlumberJobDetailPage(
          job: job,
          plumberId: _plumberId ?? "",
          plumberName: _plumberName,
          onUpdated: _loadPlumberData,
          onOpenChat: () => setState(() => _tabIndex = 2),
        ),
      ),
    );
  }

  void _handleNotificationLink(String? link) {
    if (link == null || link.isEmpty) return;
    if (link.contains("chat") || link.contains("message")) {
      setState(() => _tabIndex = 2);
      return;
    }
    if (link.contains("earnings") || link.contains("payment")) {
      setState(() => _tabIndex = 3);
      return;
    }
    final matchingJob = _jobs.where((j) => link.contains(j.ticketNumber)).firstOrNull;
    if (matchingJob != null) {
      _openJobDetail(matchingJob);
      return;
    }
    setState(() => _tabIndex = 1);
  }

  Future<void> _signOut() async {
    await PresenceService.instance.stop();
    final token = GoogleServicesBootstrap.fcmToken;
    if (token != null) {
      await FlowGuardApiClient.deactivateDeviceToken(token).catchError((_) {});
    }
    await SupabaseConfig.client.auth.signOut();
  }

  void _openPayoutsListSheet(NumberFormat naira) {
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      backgroundColor: FlowGuardTheme.surface,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
      ),
      builder: (ctx) => DraggableScrollableSheet(
        expand: false,
        initialChildSize: 0.72,
        maxChildSize: 0.92,
        minChildSize: 0.45,
        builder: (_, scrollCtrl) => Padding(
          padding: const EdgeInsets.fromLTRB(20, 4, 20, 24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  const Text(
                    "Payouts & receipts",
                    style: TextStyle(
                      fontFamily: FlowGuardTheme.displayFont,
                      fontSize: 20,
                      fontWeight: FontWeight.w700,
                      letterSpacing: -0.4,
                      color: FlowGuardTheme.navy,
                    ),
                  ),
                  Text(
                    "₦${naira.format(_verifiedEarnings)}",
                    style: const TextStyle(
                      fontFamily: FlowGuardTheme.displayFont,
                      fontSize: 18,
                      fontWeight: FontWeight.w700,
                      color: FlowGuardTheme.navy,
                      fontFeatures: [FontFeature.tabularFigures()],
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 12),
              const Divider(color: FlowGuardTheme.border, height: 1),
              Expanded(
                child: _earningsLedger.isEmpty
                    ? const Center(
                        child: Text(
                          "No payouts recorded yet.",
                          style: TextStyle(color: FlowGuardTheme.mutedText),
                        ),
                      )
                    : ListView.separated(
                        controller: scrollCtrl,
                        itemCount: _earningsLedger.length,
                        separatorBuilder: (_, __) => const Divider(
                          color: FlowGuardTheme.border,
                          height: 1,
                        ),
                        itemBuilder: (_, idx) {
                          final row = _earningsLedger[idx];
                          return InkWell(
                            onTap: () {
                              Navigator.pop(ctx);
                              _openEarningsReceipt(row, naira);
                            },
                            child: Padding(
                              padding: const EdgeInsets.symmetric(vertical: 14),
                              child: Row(
                                mainAxisAlignment:
                                    MainAxisAlignment.spaceBetween,
                                children: [
                                  Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        row["ticket"] as String,
                                        style: const TextStyle(
                                          fontWeight: FontWeight.w600,
                                          fontSize: 14,
                                          color: FlowGuardTheme.ink,
                                        ),
                                      ),
                                      const SizedBox(height: 2),
                                      Text(
                                        (row["approved"] as bool)
                                            ? "Verified · Print receipt"
                                            : "Pending · Print receipt",
                                        style: const TextStyle(
                                          fontSize: 12,
                                          color: FlowGuardTheme.mutedText,
                                        ),
                                      ),
                                    ],
                                  ),
                                  Row(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Text(
                                        "₦${naira.format(row["amount"] as double)}",
                                        style: const TextStyle(
                                          fontFamily:
                                              FlowGuardTheme.displayFont,
                                          fontWeight: FontWeight.w700,
                                          fontSize: 15,
                                          color: FlowGuardTheme.navy,
                                          fontFeatures: [
                                            FontFeature.tabularFigures(),
                                          ],
                                        ),
                                      ),
                                      const SizedBox(width: 8),
                                      const Icon(
                                        Icons.print_outlined,
                                        size: 18,
                                        color: FlowGuardTheme.mutedText,
                                      ),
                                    ],
                                  ),
                                ],
                              ),
                            ),
                          );
                        },
                      ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  void _openEarningsReceipt(Map<String, dynamic> row, NumberFormat naira) {
    final ticket = row["ticket"] as String;
    final amount = "₦${naira.format(row["amount"] as double)}";
    final status =
        (row["approved"] as bool) ? "Approved / Payable" : "Pending Approval";
    final created = (row["created_at"] as String).split("T").first;
    final receiptText =
        "FLOWGUARD PLUMBING PAYOUT RECEIPT\nTicket: $ticket\nTechnician: $_plumberName\nAmount: $amount\nStatus: $status\nDate: $created";

    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      backgroundColor: FlowGuardTheme.surface,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
      ),
      builder: (ctx) => Padding(
        padding: const EdgeInsets.fromLTRB(22, 4, 22, 28),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Text(
              "Payout receipt",
              style: TextStyle(
                fontFamily: FlowGuardTheme.displayFont,
                fontSize: 20,
                fontWeight: FontWeight.w700,
                letterSpacing: -0.4,
                color: FlowGuardTheme.navy,
              ),
            ),
            const SizedBox(height: 14),
            const Divider(color: FlowGuardTheme.border, height: 1),
            _receiptRow("Ticket", ticket),
            const Divider(color: FlowGuardTheme.border, height: 1),
            _receiptRow("Technician", _plumberName),
            const Divider(color: FlowGuardTheme.border, height: 1),
            _receiptRow("Amount", amount),
            const Divider(color: FlowGuardTheme.border, height: 1),
            _receiptRow("Status", status),
            if (created.isNotEmpty) ...[
              const Divider(color: FlowGuardTheme.border, height: 1),
              _receiptRow("Date", created),
            ],
            const SizedBox(height: 20),
            SizedBox(
              height: 48,
              child: ElevatedButton.icon(
                onPressed: () {
                  Clipboard.setData(ClipboardData(text: receiptText));
                  Navigator.pop(ctx);
                  ScaffoldMessenger.of(context).showSnackBar(
                    const SnackBar(
                      content: Text("Receipt copied."),
                    ),
                  );
                },
                icon: const Icon(Icons.copy_outlined, size: 18),
                label: const Text("Copy receipt", maxLines: 1),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _receiptRow(String label, String value) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 12),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(
            label,
            style: const TextStyle(
              fontSize: 13,
              color: FlowGuardTheme.mutedText,
            ),
          ),
          Text(
            value,
            style: const TextStyle(
              fontSize: 14,
              fontWeight: FontWeight.w600,
              color: FlowGuardTheme.ink,
              fontFeatures: [FontFeature.tabularFigures()],
            ),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final activeJob = _jobs
            .where((j) => j.isActive && (_tripStates[j.id] == "on_the_way"))
            .firstOrNull ??
        _jobs.where((j) => j.isActive).firstOrNull;
    final completedCount = _jobs
        .where((j) => j.status == "completed" || j.status == "work_completed")
        .length;
    final laterJobs =
        _jobs.where((j) => activeJob == null || j.id != activeJob.id).toList();
    final naira = NumberFormat("#,##0");
    final todayPrefix = DateTime.now().toIso8601String().split("T").first;
    final earnedToday = _earningsLedger
        .where(
          (r) =>
              (r["approved"] == true) &&
              (r["created_at"]?.toString().startsWith(todayPrefix) ?? false),
        )
        .fold<double>(0, (sum, r) => sum + ((r["amount"] as num?)?.toDouble() ?? 0));
    final isMorning = DateTime.now().hour < 12;

    final filteredJobs = _jobs.where((j) {
      if (_jobFilter == "active") return j.isActive;
      if (_jobFilter == "completed") {
        return j.status == "completed" || j.status == "work_completed";
      }
      return true;
    }).toList();

    final pages = [
      // 1. TODAY TAB
      RefreshIndicator(
        onRefresh: _loadPlumberData,
        child: _loading && _jobs.isEmpty
            ? const _PlumberHomeSkeleton()
            : ListView(
                padding: const EdgeInsets.only(bottom: 32),
                children: [
                  // Edge-to-edge Navy Hero Block with Online/Offline Toggle Top Right
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.fromLTRB(20, 14, 20, 24),
                    decoration: const BoxDecoration(
                      color: FlowGuardTheme.navy,
                      borderRadius: BorderRadius.vertical(
                        bottom: Radius.circular(28),
                      ),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            Expanded(
                              child: Row(
                                children: [
                                  Container(
                                    width: 8,
                                    height: 8,
                                    decoration: BoxDecoration(
                                      shape: BoxShape.circle,
                                      color: activeJob != null
                                          ? FlowGuardTheme.gold
                                          : _isAvailable
                                              ? const Color(0xFF34D399)
                                              : Colors.white38,
                                    ),
                                  ),
                                  const SizedBox(width: 8),
                                  Expanded(
                                    child: Text(
                                      activeJob != null
                                          ? "${_tripStates[activeJob.id] == "on_the_way" ? "On the way" : _tripStates[activeJob.id] == "arrived" ? "On site" : "Next job"} · ${activeJob.ticketNumber}"
                                          : _gpsStatus,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: const TextStyle(
                                        color: Colors.white70,
                                        fontSize: 12,
                                        fontWeight: FontWeight.w500,
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            const SizedBox(width: 10),
                            InkWell(
                              onTap: _toggleDuty,
                              borderRadius: BorderRadius.circular(999),
                              child: Container(
                                constraints: const BoxConstraints(minHeight: 44),
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 14,
                                  vertical: 10,
                                ),
                                decoration: BoxDecoration(
                                  color: _isAvailable
                                      ? Colors.white.withValues(alpha: 0.14)
                                      : Colors.white.withValues(alpha: 0.08),
                                  borderRadius: BorderRadius.circular(999),
                                ),
                                child: Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Container(
                                      width: 8,
                                      height: 8,
                                      decoration: BoxDecoration(
                                        shape: BoxShape.circle,
                                        color: _isAvailable
                                            ? const Color(0xFF34D399)
                                            : Colors.white38,
                                      ),
                                    ),
                                    const SizedBox(width: 7),
                                    Text(
                                      _isAvailable ? "Online" : "Offline",
                                      style: TextStyle(
                                        fontSize: 12,
                                        fontWeight: FontWeight.w600,
                                        color: _isAvailable
                                            ? Colors.white
                                            : Colors.white70,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 18),
                        if (activeJob != null) ...[
                          Text(
                            activeJob.problemCategory,
                            style: const TextStyle(
                              fontFamily: FlowGuardTheme.displayFont,
                              color: Colors.white,
                              fontSize: 32,
                              height: 1.1,
                              fontWeight: FontWeight.w700,
                              letterSpacing: -0.8,
                            ),
                          ),
                          const SizedBox(height: 8),
                          Text(
                            activeJob.addressInKano,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              color: Colors.white70,
                              fontSize: 14,
                            ),
                          ),
                          const SizedBox(height: 22),
                          Row(
                            children: [
                              Expanded(
                                child: SizedBox(
                                  height: 48,
                                  child: ElevatedButton.icon(
                                    onPressed: () => _openJobDetail(activeJob),
                                    style: ElevatedButton.styleFrom(
                                      backgroundColor: FlowGuardTheme.gold,
                                      foregroundColor: FlowGuardTheme.navy,
                                      elevation: 0,
                                      shape: RoundedRectangleBorder(
                                        borderRadius: BorderRadius.circular(14),
                                      ),
                                    ),
                                    icon: const Icon(
                                      Icons.navigation_rounded,
                                      size: 18,
                                    ),
                                    label: const Text(
                                      "Navigate",
                                      maxLines: 1,
                                      style: TextStyle(
                                        fontWeight: FontWeight.w700,
                                        fontSize: 14,
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                              if (activeJob.customerPhone != null &&
                                  activeJob.customerPhone!.isNotEmpty) ...[
                                const SizedBox(width: 10),
                                InkWell(
                                  onTap: () => launchUrl(
                                    Uri.parse("tel:${activeJob.customerPhone}"),
                                  ),
                                  borderRadius: BorderRadius.circular(999),
                                  child: Container(
                                    width: 48,
                                    height: 48,
                                    decoration: BoxDecoration(
                                      shape: BoxShape.circle,
                                      color: Colors.white.withValues(alpha: 0.14),
                                    ),
                                    child: const Icon(
                                      Icons.phone_outlined,
                                      color: Colors.white,
                                      size: 20,
                                    ),
                                  ),
                                ),
                              ],
                              const SizedBox(width: 10),
                              InkWell(
                                onTap: () => setState(() => _tabIndex = 2),
                                borderRadius: BorderRadius.circular(999),
                                child: Container(
                                  width: 48,
                                  height: 48,
                                  decoration: BoxDecoration(
                                    shape: BoxShape.circle,
                                    color: Colors.white.withValues(alpha: 0.14),
                                  ),
                                  child: const Icon(
                                    Icons.chat_bubble_outline_rounded,
                                    color: Colors.white,
                                    size: 20,
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ] else ...[
                          Text(
                            _isAvailable
                                ? (isMorning
                                    ? "Barka da safiya"
                                    : "Ready for dispatch")
                                : "You're off duty",
                            style: const TextStyle(
                              fontFamily: FlowGuardTheme.displayFont,
                              color: Colors.white,
                              fontSize: 30,
                              height: 1.12,
                              fontWeight: FontWeight.w700,
                              letterSpacing: -0.7,
                            ),
                          ),
                          const SizedBox(height: 8),
                          Text(
                            _isAvailable
                                ? "No active job yet. New Kano assignments will appear here."
                                : "Switch online to receive nearby plumbing jobs.",
                            style: const TextStyle(
                              color: Colors.white70,
                              fontSize: 14,
                            ),
                          ),
                          const SizedBox(height: 20),
                          SizedBox(
                            width: double.infinity,
                            height: 48,
                            child: ElevatedButton(
                              onPressed: _isAvailable
                                  ? () => setState(() => _tabIndex = 1)
                                  : _toggleDuty,
                              style: ElevatedButton.styleFrom(
                                backgroundColor: FlowGuardTheme.gold,
                                foregroundColor: FlowGuardTheme.navy,
                                elevation: 0,
                                shape: RoundedRectangleBorder(
                                  borderRadius: BorderRadius.circular(14),
                                ),
                              ),
                              child: Text(
                                _isAvailable ? "View jobs" : "Go online",
                                maxLines: 1,
                                style: const TextStyle(
                                  fontWeight: FontWeight.w700,
                                  fontSize: 14,
                                ),
                              ),
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),

                  // Two quiet stats below hero (no boxed card grid)
                  Padding(
                    padding: const EdgeInsets.fromLTRB(20, 20, 20, 18),
                    child: IntrinsicHeight(
                      child: Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  earnedToday > 0
                                      ? "EARNED TODAY"
                                      : "VERIFIED PAYOUTS",
                                  style: const TextStyle(
                                    fontSize: 11,
                                    fontWeight: FontWeight.w600,
                                    letterSpacing: 0.6,
                                    color: FlowGuardTheme.mutedText,
                                  ),
                                ),
                                const SizedBox(height: 4),
                                Text(
                                  "₦${naira.format(earnedToday > 0 ? earnedToday : _verifiedEarnings)}",
                                  style: const TextStyle(
                                    fontFamily: FlowGuardTheme.displayFont,
                                    fontSize: 22,
                                    fontWeight: FontWeight.w700,
                                    letterSpacing: -0.4,
                                    color: FlowGuardTheme.navy,
                                    fontFeatures: [FontFeature.tabularFigures()],
                                  ),
                                ),
                              ],
                            ),
                          ),
                          const VerticalDivider(
                            color: FlowGuardTheme.border,
                            thickness: 1,
                            width: 28,
                          ),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                const Text(
                                  "JOBS DONE",
                                  style: TextStyle(
                                    fontSize: 11,
                                    fontWeight: FontWeight.w600,
                                    letterSpacing: 0.6,
                                    color: FlowGuardTheme.mutedText,
                                  ),
                                ),
                                const SizedBox(height: 4),
                                Text.rich(
                                  TextSpan(
                                    children: [
                                      TextSpan(
                                        text: "$completedCount",
                                        style: const TextStyle(
                                          fontFamily: FlowGuardTheme.displayFont,
                                          fontSize: 22,
                                          fontWeight: FontWeight.w700,
                                          letterSpacing: -0.4,
                                          color: FlowGuardTheme.navy,
                                          fontFeatures: [
                                            FontFeature.tabularFigures(),
                                          ],
                                        ),
                                      ),
                                      TextSpan(
                                        text: " of ${_jobs.length}",
                                        style: const TextStyle(
                                          fontSize: 14,
                                          fontWeight: FontWeight.w500,
                                          color: FlowGuardTheme.mutedText,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),

                  const Padding(
                    padding: EdgeInsets.symmetric(horizontal: 20),
                    child: Divider(color: FlowGuardTheme.border, height: 1),
                  ),

                  // Flat "Later" list
                  Padding(
                    padding: const EdgeInsets.fromLTRB(20, 18, 20, 6),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        const Text(
                          "Later",
                          style: TextStyle(
                            fontFamily: FlowGuardTheme.displayFont,
                            fontSize: 17,
                            fontWeight: FontWeight.w700,
                            letterSpacing: -0.3,
                            color: FlowGuardTheme.navy,
                          ),
                        ),
                        if (_jobs.isNotEmpty)
                          TextButton(
                            onPressed: () => setState(() => _tabIndex = 1),
                            child: const Text(
                              "All jobs",
                              style: TextStyle(
                                color: FlowGuardTheme.mutedText,
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ),
                      ],
                    ),
                  ),
                  if (laterJobs.isEmpty)
                    Padding(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 20,
                        vertical: 16,
                      ),
                      child: Text(
                        activeJob != null
                            ? "No other jobs queued right now."
                            : "No jobs assigned yet.",
                        style: const TextStyle(
                          fontSize: 14,
                          color: FlowGuardTheme.mutedText,
                        ),
                      ),
                    )
                  else
                    Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 20),
                      child: Column(
                        children: [
                          for (int i = 0;
                              i < laterJobs.take(6).length;
                              i++) ...[
                            const Divider(
                              color: FlowGuardTheme.border,
                              height: 1,
                            ),
                            _jobRow(laterJobs[i]),
                          ],
                        ],
                      ),
                    ),
                ],
              ),
      ),

      // 2. JOBS TAB
      Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 12, 20, 8),
            child: Row(
              children: [
                _filterChip("All", "all"),
                const SizedBox(width: 8),
                _filterChip("Active", "active"),
                const SizedBox(width: 8),
                _filterChip("Done", "completed"),
              ],
            ),
          ),
          Expanded(
            child: RefreshIndicator(
              onRefresh: _loadPlumberData,
              child: filteredJobs.isEmpty
                  ? ListView(
                      children: const [
                        SizedBox(height: 90),
                        Center(
                          child: Text(
                            "No jobs in this filter.",
                            style: TextStyle(color: FlowGuardTheme.mutedText),
                          ),
                        ),
                      ],
                    )
                  : ListView.separated(
                      padding: const EdgeInsets.symmetric(horizontal: 20),
                      itemCount: filteredJobs.length,
                      separatorBuilder: (_, __) => const Divider(
                        color: FlowGuardTheme.border,
                        height: 1,
                      ),
                      itemBuilder: (_, idx) => _jobRow(filteredJobs[idx]),
                    ),
            ),
          ),
        ],
      ),

      // 3. CHAT TAB
      TicketChatView(
        tickets: _jobs,
        senderRole: "plumber",
        senderName: _plumberName,
        senderId: _plumberId ?? "",
      ),

      // 4. ME TAB (Profile + Payouts button)
      RefreshIndicator(
        onRefresh: _loadPlumberData,
        child: ListView(
          padding: const EdgeInsets.only(bottom: 32),
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 12, 20, 0),
              child: Column(
                children: [
                  const Divider(color: FlowGuardTheme.border, height: 1),
                  InkWell(
                    onTap: () => _openPayoutsListSheet(naira),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(vertical: 16),
                      child: Row(
                        children: [
                          Container(
                            width: 40,
                            height: 40,
                            decoration: BoxDecoration(
                              shape: BoxShape.circle,
                              color: FlowGuardTheme.navy.withValues(alpha: 0.08),
                            ),
                            child: const Icon(
                              Icons.receipt_long_outlined,
                              size: 20,
                              color: FlowGuardTheme.navy,
                            ),
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                const Text(
                                  "Payouts & receipts",
                                  style: TextStyle(
                                    fontWeight: FontWeight.w600,
                                    fontSize: 15,
                                    color: FlowGuardTheme.ink,
                                  ),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  "${_earningsLedger.length} records · Tap to view & print",
                                  style: const TextStyle(
                                    fontSize: 12,
                                    color: FlowGuardTheme.mutedText,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          Text(
                            "₦${naira.format(_verifiedEarnings)}",
                            style: const TextStyle(
                              fontFamily: FlowGuardTheme.displayFont,
                              fontWeight: FontWeight.w700,
                              fontSize: 15,
                              color: FlowGuardTheme.navy,
                              fontFeatures: [FontFeature.tabularFigures()],
                            ),
                          ),
                          const SizedBox(width: 4),
                          const Icon(
                            Icons.chevron_right_rounded,
                            color: FlowGuardTheme.mutedText,
                          ),
                        ],
                      ),
                    ),
                  ),
                  const Divider(color: FlowGuardTheme.border, height: 1),
                ],
              ),
            ),
            SizedBox(
              height: 580,
              child: FlowGuardProfileView(
                role: "plumber",
                fullName: _plumberName,
                phone: _plumberPhone ?? "",
                email: widget.user.email ?? "",
                location: _address ?? "Kano State, Nigeria",
                avatarUrl: _avatarUrl,
                isVerifiedTechnician: _verificationStatus == "approved",
                rating: _rating,
                bankName: _bankName,
                accountNumber: _accountNumber,
                accountName: _accountName,
                onProfileUpdated: _loadPlumberData,
                onSignOut: _signOut,
              ),
            ),
          ],
        ),
      ),
    ];

    return Scaffold(
      backgroundColor: FlowGuardTheme.surface,
      appBar: AppBar(
        backgroundColor:
            _tabIndex == 0 ? FlowGuardTheme.navy : FlowGuardTheme.surface,
        foregroundColor:
            _tabIndex == 0 ? Colors.white : FlowGuardTheme.navy,
        elevation: 0,
        titleSpacing: 20,
        title: Text(
          _tabIndex == 0
              ? "Today"
              : _tabIndex == 1
                  ? "Jobs"
                  : _tabIndex == 2
                      ? "Chat"
                      : "Me",
          style: TextStyle(
            fontFamily: FlowGuardTheme.displayFont,
            fontSize: 20,
            fontWeight: FontWeight.w700,
            letterSpacing: -0.4,
            color: _tabIndex == 0 ? Colors.white : FlowGuardTheme.navy,
          ),
        ),
        actions: [
          NotificationsButton(
            role: "plumber",
            onNavigateLink: _handleNotificationLink,
          ),
          const SizedBox(width: 8),
        ],
      ),
      body: Column(
        children: [
          if (_loadError != null)
            Container(
              width: double.infinity,
              color: FlowGuardTheme.navyDark,
              padding: const EdgeInsets.fromLTRB(20, 12, 20, 12),
              child: Row(
                children: [
                  const Icon(
                    Icons.wifi_off_rounded,
                    color: FlowGuardTheme.gold,
                    size: 18,
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text(
                          "You're offline, your job is not.",
                          style: TextStyle(
                            fontFamily: FlowGuardTheme.displayFont,
                            color: Colors.white,
                            fontWeight: FontWeight.w700,
                            fontSize: 13,
                          ),
                        ),
                        Text(
                          activeJob != null
                              ? "Last update: ${activeJob.ticketNumber} · ${StatusBadgeMeta.fromStatus(activeJob.status).label}"
                              : "Showing your last saved jobs.",
                          style: const TextStyle(
                            color: Colors.white70,
                            fontSize: 11.5,
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(width: 8),
                  TextButton(
                    onPressed: () =>
                        launchUrl(Uri.parse("tel:$_kFlowGuardSupportPhone")),
                    style: TextButton.styleFrom(
                      backgroundColor: FlowGuardTheme.gold,
                      foregroundColor: FlowGuardTheme.navy,
                      padding: const EdgeInsets.symmetric(
                        horizontal: 12,
                        vertical: 10,
                      ),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(12),
                      ),
                    ),
                    child: const Text(
                      "Call FlowGuard",
                      style: TextStyle(
                        fontWeight: FontWeight.w700,
                        fontSize: 12,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          Expanded(child: IndexedStack(index: _tabIndex, children: pages)),
        ],
      ),
      bottomNavigationBar: ValueListenableBuilder<int>(
        valueListenable: AppStateBadges.unreadMessagesCount,
        builder: (context, unreadMsgs, _) => NavigationBar(
          selectedIndex: _tabIndex,
          onDestinationSelected: (idx) {
            if (idx != _tabIndex) HapticFeedback.selectionClick();
            setState(() => _tabIndex = idx);
          },
          destinations: [
            const NavigationDestination(
              icon: Icon(Icons.today_outlined),
              selectedIcon: Icon(Icons.today_rounded),
              label: "Today",
            ),
            const NavigationDestination(
              icon: Icon(Icons.work_outline_rounded),
              selectedIcon: Icon(Icons.work_rounded),
              label: "Jobs",
            ),
            NavigationDestination(
              icon: Badge(
                isLabelVisible: unreadMsgs > 0,
                label: Text(unreadMsgs > 9 ? "9+" : "$unreadMsgs"),
                child: const Icon(Icons.chat_bubble_outline_rounded),
              ),
              selectedIcon: Badge(
                isLabelVisible: unreadMsgs > 0,
                label: Text(unreadMsgs > 9 ? "9+" : "$unreadMsgs"),
                child: const Icon(Icons.chat_bubble_rounded),
              ),
              label: "Chat",
            ),
            const NavigationDestination(
              icon: Icon(Icons.person_outline_rounded),
              selectedIcon: Icon(Icons.person_rounded),
              label: "Me",
            ),
          ],
        ),
      ),
    );
  }

  Widget _filterChip(String label, String key) {
    final selected = _jobFilter == key;
    return ChoiceChip(
      label: Text(label),
      selected: selected,
      onSelected: (_) => setState(() => _jobFilter = key),
      selectedColor: FlowGuardTheme.navy,
      backgroundColor: FlowGuardTheme.surface,
      side: BorderSide(
        color: selected ? FlowGuardTheme.navy : FlowGuardTheme.border,
      ),
      labelStyle: TextStyle(
        color: selected ? Colors.white : FlowGuardTheme.mutedText,
        fontWeight: FontWeight.w600,
        fontSize: 13,
      ),
    );
  }

  Widget _jobRow(ServiceRequestItem job) {
    final badge = StatusBadgeMeta.fromStatus(job.status);
    return InkWell(
      onTap: () => _openJobDetail(job),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 14),
        child: Row(
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    job.problemCategory,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontWeight: FontWeight.w600,
                      fontSize: 15,
                      color: FlowGuardTheme.ink,
                    ),
                  ),
                  const SizedBox(height: 3),
                  Text(
                    "${job.addressInKano} · ${job.ticketNumber}",
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontSize: 12.5,
                      color: FlowGuardTheme.mutedText,
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(width: 12),
            Text(
              badge.label,
              style: const TextStyle(
                fontSize: 12.5,
                fontWeight: FontWeight.w600,
                color: FlowGuardTheme.navy,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _PlumberHomeSkeleton extends StatelessWidget {
  const _PlumberHomeSkeleton();

  @override
  Widget build(BuildContext context) {
    return ListView(
      padding: EdgeInsets.zero,
      children: [
        Container(
          height: 220,
          decoration: const BoxDecoration(
            color: FlowGuardTheme.navy,
            borderRadius: BorderRadius.vertical(bottom: Radius.circular(28)),
          ),
          padding: const EdgeInsets.all(20),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisAlignment: MainAxisAlignment.end,
            children: [
              Container(
                width: 180,
                height: 28,
                decoration: BoxDecoration(
                  color: Colors.white12,
                  borderRadius: BorderRadius.circular(8),
                ),
              ),
              const SizedBox(height: 12),
              Container(
                width: 240,
                height: 14,
                decoration: BoxDecoration(
                  color: Colors.white10,
                  borderRadius: BorderRadius.circular(6),
                ),
              ),
              const SizedBox(height: 20),
              Container(
                width: double.infinity,
                height: 48,
                decoration: BoxDecoration(
                  color: Colors.white12,
                  borderRadius: BorderRadius.circular(14),
                ),
              ),
            ],
          ),
        ),
        Padding(
          padding: const EdgeInsets.all(20),
          child: Column(
            children: List.generate(
              3,
              (_) => Padding(
                padding: const EdgeInsets.only(bottom: 18),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Container(
                      width: 170,
                      height: 16,
                      decoration: BoxDecoration(
                        color: FlowGuardTheme.border,
                        borderRadius: BorderRadius.circular(6),
                      ),
                    ),
                    Container(
                      width: 64,
                      height: 14,
                      decoration: BoxDecoration(
                        color: FlowGuardTheme.border,
                        borderRadius: BorderRadius.circular(6),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ],
    );
  }
}
