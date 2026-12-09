import "dart:async";
import "package:flutter/material.dart";
import "package:flutter/services.dart";
import "package:url_launcher/url_launcher.dart";
import "package:intl/intl.dart";
import "package:supabase_flutter/supabase_flutter.dart";
import "package:flowguard_plumbing/core/api_client.dart";
import "package:flowguard_plumbing/core/app_state_badges.dart";
import "package:flowguard_plumbing/core/google_services.dart";
import "package:flowguard_plumbing/core/presence_service.dart";
import "package:flowguard_plumbing/core/supabase_config.dart";
import "package:flowguard_plumbing/features/customer/customer_request_detail_page.dart";
import "package:flowguard_plumbing/features/customer/new_request_sheet.dart";
import "package:flowguard_plumbing/features/customer/zainab_support_sheet.dart";
import "package:flowguard_plumbing/features/shared/notifications_sheet.dart";
import "package:flowguard_plumbing/features/shared/profile_and_edit_pages.dart";
import "package:flowguard_plumbing/features/shared/ticket_chat_view.dart";
import "package:flowguard_plumbing/models/flowguard_models.dart";
import "package:flowguard_plumbing/theme/app_theme.dart";

class CustomerShell extends StatefulWidget {
  final User user;

  const CustomerShell({super.key, required this.user});

  @override
  State<CustomerShell> createState() => _CustomerShellState();
}

class _CustomerShellState extends State<CustomerShell> {
  int _tabIndex = 0;
  bool _loading = true;
  List<ServiceCategoryItem> _categories = [];
  List<ServiceRequestItem> _requests = [];
  Map<String, QuotationData> _quotesByTicket = {};
  List<Map<String, dynamic>> _payments = [];
  BankDetailsData? _bankDetails;
  String _customerId = "";
  String _customerName = "Customer";
  String _customerPhone = "";
  String? _savedAddress;
  String? _avatarUrl;
  String? _loadError;

  @override
  void initState() {
    super.initState();
    _loadCustomerData();
  }

  Future<void> _loadCustomerData() async {
    setState(() {
      _loading = true;
      _loadError = null;
    });
    try {
      final client = SupabaseConfig.client;

      final results = await Future.wait<dynamic>([
        (() async => await client
            .from("service_categories")
            .select("*")
            .eq("is_active", true)
            .order("sort_order", ascending: true))(),
        FlowGuardApiClient.fetchPaymentsAndBank(role: "customer"),
        FlowGuardApiClient.fetchProfile(role: "customer"),
      ]);

      final catRows = results[0] as List<dynamic>;
      final parsedCategories = catRows
          .whereType<Map<String, dynamic>>()
          .where(
            (r) =>
                r["visible"] != false &&
                r["active"] != false &&
                r["deleted_at"] == null,
          )
          .map((r) => ServiceCategoryItem.fromJson(r))
          .toList();

      final payAndBank = results[1] as Map<String, dynamic>;
      BankDetailsData? bank;
      if (payAndBank["bankDetails"] is Map<String, dynamic>) {
        bank = BankDetailsData.fromSettingsValue(
          payAndBank["bankDetails"] as Map<String, dynamic>,
        );
      }
      final rawPayments = payAndBank["payments"] as List? ?? [];
      final parsedPayments =
          rawPayments.whereType<Map<String, dynamic>>().toList();

      final profileResp = results[2] as Map<String, dynamic>?;
      final profileMap = profileResp?["profile"] as Map<String, dynamic>?;

      String customerId = profileMap?["id"]?.toString() ?? "";
      String displayName = profileMap?["full_name"]?.toString() ??
          widget.user.userMetadata?["full_name"]?.toString() ??
          "Customer";
      String phone =
          profileMap?["phone"]?.toString() ?? widget.user.phone ?? "";
      String? savedAddr = profileMap?["address"]?.toString();
      String? avatarUrl = profileMap?["avatar_url"]?.toString();

      if (customerId.isEmpty) {
        final customerRows = await client
            .from("customers")
            .select("id, full_name, phone, address, avatar_url")
            .eq("auth_user_id", widget.user.id)
            .limit(1);
        if (customerRows.isNotEmpty) {
          customerId = customerRows.first["id"]?.toString() ?? "";
          displayName =
              customerRows.first["full_name"]?.toString() ?? displayName;
          phone = customerRows.first["phone"]?.toString() ?? phone;
          savedAddr = customerRows.first["address"]?.toString();
          avatarUrl = customerRows.first["avatar_url"]?.toString();
        }
      }

      final reqList = <ServiceRequestItem>[];
      final quotesMap = <String, QuotationData>{};
      if (customerId.isNotEmpty) {
        final rows = await client
            .from("service_requests")
            .select()
            .eq("customer_id", customerId)
            .order("created_at", ascending: false);
        for (final row in rows) {
          if (row["deleted_at"] == null) {
            reqList.add(ServiceRequestItem.fromJson(row));
          }
        }
        final ticketNumbers = reqList
            .map((r) => r.ticketNumber)
            .where((t) => t.isNotEmpty)
            .toList();
        if (ticketNumbers.isNotEmpty) {
          final qRows = await client
              .from("quotations")
              .select()
              .inFilter("ticket_number", ticketNumbers)
              .order("created_at", ascending: false);
          for (final qRow in qRows) {
            final t = (qRow["ticket_number"] ?? "").toString();
            if (t.isNotEmpty && !quotesMap.containsKey(t)) {
              quotesMap[t] = QuotationData.fromJson(qRow);
            }
          }
        }
      }

      if (mounted) {
        setState(() {
          _categories = parsedCategories;
          _requests = reqList;
          _quotesByTicket = quotesMap;
          _payments = parsedPayments;
          _bankDetails = bank;
          _customerId = customerId;
          _customerName = displayName;
          _customerPhone = phone;
          _savedAddress = savedAddr;
          _avatarUrl = avatarUrl;
          _loading = false;
          _loadError = null;
        });
      }
      if (customerId.isNotEmpty) {
        PresenceService.instance.start(role: "customer", actorId: customerId);
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          _loading = false;
          _loadError = "Unable to load your dashboard. Check your connection.";
        });
      }
    }
  }

  void _openNewRequestSheet([String? initialCategory]) {
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (_) => NewRequestSheet(
        customerId: _customerId,
        customerName: _customerName,
        customerPhone: _customerPhone,
        savedAddress: _savedAddress,
        categories: _categories,
        initialCategory: initialCategory,
        onCreated: _loadCustomerData,
      ),
    );
  }

  void _openZainabSupport() {
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (_) => ZainabSupportSheet(customerName: _customerName),
    );
  }

  void _openRequestDetail(ServiceRequestItem req) {
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => CustomerRequestDetailPage(
          request: req,
          bankDetails: _bankDetails,
          onUpdated: _loadCustomerData,
          onOpenChat: () => setState(() => _tabIndex = 2),
        ),
      ),
    );
  }

  String _lastKnownUpdate() {
    if (_requests.isEmpty) return "No recent job updates yet.";
    final req = _requests.first;
    final meta = StatusBadgeMeta.fromStatus(req.status);
    return "${req.ticketNumber} · ${meta.label}";
  }

  Future<void> _callFlowGuard() async {
    await launchUrl(Uri.parse("tel:+2348063298575"));
  }

  bool _isPaid(Map<String, dynamic> p) {
    final st = (p["verification_status"]?.toString() ?? "").toLowerCase();
    return st == "verified" || st == "confirmed";
  }

  double _paymentAmount(Map<String, dynamic> p) =>
      double.tryParse(p["total_payment"]?.toString() ?? "") ?? 0;

  double get _paidTotal => _payments
      .where(_isPaid)
      .fold<double>(0, (sum, p) => sum + _paymentAmount(p));

  void _openPaymentsListSheet() {
    final naira = NumberFormat("#,##0", "en_NG");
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
                    "Payments",
                    style: TextStyle(
                      fontFamily: FlowGuardTheme.displayFont,
                      fontSize: 20,
                      fontWeight: FontWeight.w700,
                      letterSpacing: -0.4,
                      color: FlowGuardTheme.navy,
                    ),
                  ),
                  Text(
                    "₦${naira.format(_paidTotal)}",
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
                child: _payments.isEmpty
                    ? const Center(
                        child: Text(
                          "No payments yet",
                          style: TextStyle(color: FlowGuardTheme.mutedText),
                        ),
                      )
                    : ListView.separated(
                        controller: scrollCtrl,
                        itemCount: _payments.length,
                        separatorBuilder: (_, __) => const Divider(
                          color: FlowGuardTheme.border,
                          height: 1,
                        ),
                        itemBuilder: (_, idx) {
                          final p = _payments[idx];
                          return InkWell(
                            onTap: () {
                              Navigator.pop(ctx);
                              _openPaymentReceipt(p, naira);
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
                                        p["ticket_number"]?.toString() ?? "",
                                        style: const TextStyle(
                                          fontWeight: FontWeight.w600,
                                          fontSize: 14,
                                          color: FlowGuardTheme.ink,
                                        ),
                                      ),
                                      const SizedBox(height: 2),
                                      Text(
                                        _isPaid(p) ? "Paid" : "Pending",
                                        style: const TextStyle(
                                          fontSize: 12,
                                          color: FlowGuardTheme.mutedText,
                                        ),
                                      ),
                                    ],
                                  ),
                                  Text(
                                    "₦${naira.format(_paymentAmount(p))}",
                                    style: const TextStyle(
                                      fontFamily: FlowGuardTheme.displayFont,
                                      fontWeight: FontWeight.w700,
                                      fontSize: 15,
                                      color: FlowGuardTheme.navy,
                                      fontFeatures: [
                                        FontFeature.tabularFigures(),
                                      ],
                                    ),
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

  void _openPaymentReceipt(Map<String, dynamic> p, NumberFormat naira) {
    final ticket = p["ticket_number"]?.toString() ?? "";
    final amount = "₦${naira.format(_paymentAmount(p))}";
    final status = _isPaid(p) ? "Paid" : "Pending";
    final created = (p["created_at"]?.toString() ?? "").split("T").first;
    final receiptText =
        "FLOWGUARD PLUMBING RECEIPT\nTicket: $ticket\nCustomer: $_customerName\nAmount: $amount\nStatus: $status${created.isEmpty ? "" : "\nDate: $created"}";

    Widget row(String label, String value) => Padding(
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
              "Receipt",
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
            row("Ticket", ticket),
            const Divider(color: FlowGuardTheme.border, height: 1),
            row("Amount", amount),
            const Divider(color: FlowGuardTheme.border, height: 1),
            row("Status", status),
            if (created.isNotEmpty) ...[
              const Divider(color: FlowGuardTheme.border, height: 1),
              row("Date", created),
            ],
            const SizedBox(height: 20),
            SizedBox(
              height: 48,
              child: ElevatedButton.icon(
                onPressed: () {
                  Clipboard.setData(ClipboardData(text: receiptText));
                  Navigator.pop(ctx);
                  ScaffoldMessenger.of(context).showSnackBar(
                    const SnackBar(content: Text("Receipt copied")),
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

  double? _priceForTicket(String ticketNumber) {
    for (final p in _payments) {
      if ((p["ticket_number"]?.toString() ?? "") == ticketNumber) {
        final st = (p["verification_status"]?.toString() ?? "").toLowerCase();
        if (st == "verified" || st == "confirmed") {
          final amt = double.tryParse(p["total_payment"]?.toString() ?? "");
          if (amt != null && amt > 0) return amt;
        }
      }
    }
    final q = _quotesByTicket[ticketNumber];
    if (q != null && q.totalAmount > 0) return q.totalAmount;
    return null;
  }

  @override
  Widget build(BuildContext context) {
    final pages = [
      _CustomerHomeTab(
        customerName: _customerName,
        loading: _loading,
        requests: _requests,
        quotesByTicket: _quotesByTicket,
        priceForTicket: _priceForTicket,
        onRefresh: _loadCustomerData,
        onNewRequest: () => _openNewRequestSheet(),
        onOpenRequest: _openRequestDetail,
        onViewAllRequests: () => setState(() => _tabIndex = 1),
        onOpenZainab: _openZainabSupport,
        onCallFlowGuard: _callFlowGuard,
      ),
      _CustomerRequestsTab(
        requests: _requests,
        priceForTicket: _priceForTicket,
        onNewRequest: () => _openNewRequestSheet(),
        onOpenRequest: _openRequestDetail,
      ),
      TicketChatView(
        tickets: _requests,
        senderRole: "customer",
        senderName: _customerName,
        senderId: _customerId,
      ),
      FlowGuardProfileView(
        role: "customer",
        fullName: _customerName,
        phone: _customerPhone,
        email: widget.user.email ?? "",
        location: _savedAddress ?? "Kano State, Nigeria",
        avatarUrl: _avatarUrl,
        onProfileUpdated: _loadCustomerData,
        onOpenPayments: _openPaymentsListSheet,
        paymentsTitle: "Payments",
        paymentsSubtitle:
            "${_payments.length} record${_payments.length == 1 ? "" : "s"}",
        paymentsAmount: "₦${NumberFormat("#,##0", "en_NG").format(_paidTotal)}",
        onSignOut: () async {
          await PresenceService.instance.stop();
          final token = GoogleServicesBootstrap.fcmToken;
          if (token != null) {
            await FlowGuardApiClient.deactivateDeviceToken(token)
                .catchError((_) {});
          }
          await SupabaseConfig.client.auth.signOut();
        },
      ),
    ];

    final activeIdx = _tabIndex.clamp(0, pages.length - 1);

    return Scaffold(
      backgroundColor: FlowGuardTheme.surface,
      appBar: AppBar(
        titleSpacing: 16,
        title: const Text(
          "FlowGuard",
          style: TextStyle(
            fontFamily: FlowGuardTheme.displayFont,
            fontSize: 20,
            fontWeight: FontWeight.w700,
            letterSpacing: -0.4,
            color: FlowGuardTheme.ink,
          ),
        ),
        actions: [
          NotificationsButton(
            role: "customer",
            onNavigateLink: (link) {
              if (link == null || link.isEmpty) return;
              if (link.contains("messages")) {
                setState(() => _tabIndex = 2);
                return;
              }
              final match = _requests
                  .where((r) => link.contains(r.ticketNumber))
                  .firstOrNull;
              if (match != null) {
                _openRequestDetail(match);
                return;
              }
              setState(() => _tabIndex = 1);
            },
          ),
          Padding(
            padding: const EdgeInsets.only(right: 12),
            child: InkWell(
              onTap: () => setState(() => _tabIndex = 3),
              borderRadius: BorderRadius.circular(999),
              child: SizedBox(
                width: 44,
                height: 44,
                child: Center(
                  child: Container(
                    width: 34,
                    height: 34,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      border:
                          Border.all(color: FlowGuardTheme.border, width: 1.5),
                    ),
                    child: ClipOval(
                      child: _avatarUrl != null && _avatarUrl!.isNotEmpty
                          ? Image.network(
                              _avatarUrl!,
                              fit: BoxFit.cover,
                              errorBuilder: (_, __, ___) =>
                                  const _InitialsCircle(),
                            )
                          : const _InitialsCircle(),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
      body: Column(
        children: [
          if (_loadError != null)
            Container(
              width: double.infinity,
              color: FlowGuardTheme.navy,
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
              child: Row(
                children: [
                  const Icon(Icons.wifi_off_rounded,
                      color: FlowGuardTheme.gold, size: 20),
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
                            fontSize: 14,
                          ),
                        ),
                        Text(
                          "Last update: ${_lastKnownUpdate()}",
                          style: const TextStyle(
                              color: Color(0xFFC9D3E0), fontSize: 12),
                        ),
                      ],
                    ),
                  ),
                  TextButton(
                    onPressed: _callFlowGuard,
                    style: TextButton.styleFrom(
                      foregroundColor: FlowGuardTheme.gold,
                      minimumSize: const Size(44, 44),
                    ),
                    child: const Text("Call FlowGuard"),
                  ),
                  TextButton(
                    onPressed: _loadCustomerData,
                    style: TextButton.styleFrom(
                      foregroundColor: Colors.white,
                      minimumSize: const Size(44, 44),
                    ),
                    child: const Text("Retry"),
                  ),
                ],
              ),
            ),
          Expanded(child: IndexedStack(index: activeIdx, children: pages)),
        ],
      ),
      bottomNavigationBar: ValueListenableBuilder<int>(
        valueListenable: AppStateBadges.unreadMessagesCount,
        builder: (context, unreadMsgs, _) => Container(
          decoration: const BoxDecoration(
            border: Border(top: BorderSide(color: FlowGuardTheme.border)),
          ),
          child: NavigationBar(
            selectedIndex: activeIdx,
            onDestinationSelected: (idx) {
              if (idx != _tabIndex) HapticFeedback.selectionClick();
              setState(() => _tabIndex = idx);
            },
            destinations: [
              const NavigationDestination(
                icon: Icon(Icons.home_outlined),
                selectedIcon: Icon(Icons.home_rounded),
                label: "Home",
              ),
              const NavigationDestination(
                icon: Icon(Icons.handyman_outlined),
                selectedIcon: Icon(Icons.handyman_rounded),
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
      ),
    );
  }
}

class _InitialsCircle extends StatelessWidget {
  const _InitialsCircle();

  @override
  Widget build(BuildContext context) {
    return Container(
      color: FlowGuardTheme.navy,
      alignment: Alignment.center,
      child: const Icon(Icons.person_rounded,
          size: 18, color: FlowGuardTheme.gold),
    );
  }
}

class _CustomerHomeTab extends StatelessWidget {
  final String customerName;
  final bool loading;
  final List<ServiceRequestItem> requests;
  final Map<String, QuotationData> quotesByTicket;
  final double? Function(String) priceForTicket;
  final Future<void> Function() onRefresh;
  final VoidCallback onNewRequest;
  final void Function(ServiceRequestItem) onOpenRequest;
  final VoidCallback onViewAllRequests;
  final VoidCallback onOpenZainab;
  final VoidCallback onCallFlowGuard;

  const _CustomerHomeTab({
    required this.customerName,
    required this.loading,
    required this.requests,
    required this.quotesByTicket,
    required this.priceForTicket,
    required this.onRefresh,
    required this.onNewRequest,
    required this.onOpenRequest,
    required this.onViewAllRequests,
    required this.onOpenZainab,
    required this.onCallFlowGuard,
  });

  static int _segmentsForStatus(String status) {
    switch (status) {
      case "completed":
        return 4;
      case "in_progress":
      case "work_completed":
      case "awaiting_final_payment":
        return 3;
      case "contacted":
      case "scheduled":
      case "inspection_required":
      case "quotation_submitted":
      case "awaiting_approval":
      case "approved":
        return 2;
      default:
        return 1;
    }
  }

  static String _formatNaira(double amount) {
    final f = NumberFormat("#,##0", "en_NG");
    return "₦${f.format(amount.round())}";
  }

  @override
  Widget build(BuildContext context) {
    if (loading && requests.isEmpty) {
      return const _HomeSkeleton();
    }

    final activeJob = requests.where((r) => r.isActive).firstOrNull;
    final earlierJobs = requests
        .where((r) => activeJob == null || r.id != activeJob.id)
        .toList();
    final firstName =
        customerName.trim().split(RegExp(r"\s+")).firstOrNull ?? "there";
    final isMorning = DateTime.now().hour < 12;

    final heroQuote =
        activeJob != null ? quotesByTicket[activeJob.ticketNumber] : null;
    final heroHeadline = () {
      if (activeJob == null) return "";
      if (heroQuote != null && heroQuote.approvalStatus == "pending") {
        return _formatNaira(heroQuote.totalAmount);
      }
      return StatusBadgeMeta.fromStatus(activeJob.status).label;
    }();

    final heroStatusLine = () {
      if (activeJob == null) return "";
      final area = activeJob.addressInKano.isNotEmpty
          ? activeJob.addressInKano
          : "your property";
      final tech =
          activeJob.assignedTechnician?.split(RegExp(r"\s+")).firstOrNull;
      if (heroQuote != null && heroQuote.approvalStatus == "pending") {
        return "Quote ready for $area. Approve before work starts.";
      }
      if (activeJob.status == "work_completed" ||
          activeJob.status == "awaiting_final_payment") {
        return "Work is done at $area. Upload your transfer receipt.";
      }
      if (activeJob.status == "in_progress" && tech != null) {
        return "$tech is working at $area.";
      }
      if (tech != null) {
        return "$tech is assigned to $area.";
      }
      return "Our Kano dispatch desk is assigning a reviewed plumber.";
    }();

    return RefreshIndicator(
      onRefresh: onRefresh,
      color: FlowGuardTheme.navy,
      child: ListView(
        padding: const EdgeInsets.only(bottom: 32),
        children: [
          // Navy hero block — bleeds edge-to-edge with rounded bottom corners
          Container(
            width: double.infinity,
            padding: const EdgeInsets.fromLTRB(20, 18, 20, 24),
            decoration: const BoxDecoration(
              color: FlowGuardTheme.navy,
              borderRadius: BorderRadius.vertical(bottom: Radius.circular(28)),
            ),
            child: activeJob != null
                ? Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Container(
                            width: 8,
                            height: 8,
                            decoration: const BoxDecoration(
                              color: FlowGuardTheme.gold,
                              shape: BoxShape.circle,
                            ),
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              activeJob.problemCategory.isNotEmpty
                                  ? activeJob.problemCategory
                                  : activeJob.propertyType,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                color: Colors.white,
                                fontSize: 13,
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ),
                          Text(
                            activeJob.ticketNumber,
                            style: const TextStyle(
                              color: Color(0xFFC9D3E0),
                              fontSize: 11,
                              fontWeight: FontWeight.w600,
                              fontFeatures: [FontFeature.tabularFigures()],
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 16),
                      Text(
                        heroHeadline,
                        style: const TextStyle(
                          fontFamily: FlowGuardTheme.displayFont,
                          fontSize: 42,
                          height: 1.05,
                          fontWeight: FontWeight.w700,
                          letterSpacing: -1.1,
                          color: Colors.white,
                          fontFeatures: [FontFeature.tabularFigures()],
                        ),
                      ),
                      const SizedBox(height: 10),
                      Text(
                        heroStatusLine,
                        style: const TextStyle(
                          color: Color(0xFFC9D3E0),
                          fontSize: 14,
                          height: 1.4,
                        ),
                      ),
                      const SizedBox(height: 18),
                      // Four-segment progress line
                      Row(
                        children: List.generate(4, (i) {
                          final active =
                              (i + 1) <= _segmentsForStatus(activeJob.status);
                          return Expanded(
                            child: Container(
                              height: 5,
                              margin: EdgeInsets.only(right: i < 3 ? 6 : 0),
                              decoration: BoxDecoration(
                                color: active
                                    ? FlowGuardTheme.gold
                                    : Colors.white24,
                                borderRadius: BorderRadius.circular(999),
                              ),
                            ),
                          );
                        }),
                      ),
                      const SizedBox(height: 20),
                      Row(
                        children: [
                          Expanded(
                            child: ElevatedButton.icon(
                              onPressed: () => onOpenRequest(activeJob),
                              icon: const Icon(Icons.map_outlined, size: 18),
                              label: const Text("Watch on map"),
                            ),
                          ),
                          const SizedBox(width: 12),
                          SizedBox(
                            width: 48,
                            height: 48,
                            child: Material(
                              color: Colors.white12,
                              shape: const CircleBorder(),
                              child: InkWell(
                                customBorder: const CircleBorder(),
                                onTap: onCallFlowGuard,
                                child: const Icon(
                                  Icons.phone_outlined,
                                  color: Colors.white,
                                  size: 20,
                                ),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ],
                  )
                : Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        isMorning
                            ? "Barka da safiya, $firstName"
                            : "Hello, $firstName",
                        style: const TextStyle(
                          color: FlowGuardTheme.gold,
                          fontSize: 13,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      const SizedBox(height: 10),
                      const Text(
                        "Need a plumber in Kano?",
                        style: TextStyle(
                          fontFamily: FlowGuardTheme.displayFont,
                          fontSize: 32,
                          height: 1.1,
                          fontWeight: FontWeight.w700,
                          letterSpacing: -0.8,
                          color: Colors.white,
                        ),
                      ),
                      const SizedBox(height: 8),
                      const Text(
                        "Get an upfront itemised quote before any work starts.",
                        style:
                            TextStyle(color: Color(0xFFC9D3E0), fontSize: 14),
                      ),
                      const SizedBox(height: 20),
                      SizedBox(
                        width: double.infinity,
                        child: ElevatedButton.icon(
                          onPressed: onNewRequest,
                          icon: const Icon(Icons.add_rounded, size: 18),
                          label: const Text("Request a plumber"),
                        ),
                      ),
                    ],
                  ),
          ),

          // Earlier flat list
          if (earlierJobs.isNotEmpty) ...[
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 22, 20, 8),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  const Text(
                    "Earlier",
                    style: TextStyle(
                      fontFamily: FlowGuardTheme.displayFont,
                      fontSize: 17,
                      fontWeight: FontWeight.w700,
                      color: FlowGuardTheme.ink,
                    ),
                  ),
                  if (earlierJobs.length > 5)
                    TextButton(
                      onPressed: onViewAllRequests,
                      child: const Text("All jobs"),
                    ),
                ],
              ),
            ),
            const Divider(height: 1, color: FlowGuardTheme.border),
            ...earlierJobs.take(6).map((req) {
              final price = priceForTicket(req.ticketNumber);
              final meta = StatusBadgeMeta.fromStatus(req.status);
              return Column(
                children: [
                  InkWell(
                    onTap: () => onOpenRequest(req),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(
                          horizontal: 20, vertical: 14),
                      child: Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  req.problemCategory.isNotEmpty
                                      ? req.problemCategory
                                      : req.propertyType,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(
                                    fontSize: 14.5,
                                    fontWeight: FontWeight.w600,
                                    color: FlowGuardTheme.ink,
                                  ),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  "${req.addressInKano} · ${meta.label}",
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
                            price != null ? _formatNaira(price) : "View",
                            style: const TextStyle(
                              fontFamily: FlowGuardTheme.displayFont,
                              fontSize: 14.5,
                              fontWeight: FontWeight.w700,
                              color: FlowGuardTheme.ink,
                              fontFeatures: [FontFeature.tabularFigures()],
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                  const Divider(height: 1, color: FlowGuardTheme.border),
                ],
              );
            }),
          ],

          const SizedBox(height: 12),
          const Divider(height: 1, color: FlowGuardTheme.border),
          InkWell(
            onTap: onNewRequest,
            child: const Padding(
              padding: EdgeInsets.symmetric(horizontal: 20, vertical: 16),
              child: Row(
                children: [
                  Icon(Icons.add_rounded,
                      size: 20, color: FlowGuardTheme.mutedText),
                  SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      "Book another plumber",
                      style: TextStyle(
                        fontSize: 14.5,
                        fontWeight: FontWeight.w600,
                        color: FlowGuardTheme.ink,
                      ),
                    ),
                  ),
                  Icon(Icons.chevron_right_rounded,
                      color: FlowGuardTheme.mutedText),
                ],
              ),
            ),
          ),
          const Divider(height: 1, color: FlowGuardTheme.border),
          InkWell(
            onTap: onOpenZainab,
            child: const Padding(
              padding: EdgeInsets.symmetric(horizontal: 20, vertical: 16),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      "Need help? Ask Zainab",
                      style: TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w500,
                        color: FlowGuardTheme.mutedText,
                      ),
                    ),
                  ),
                  Icon(Icons.chevron_right_rounded,
                      color: FlowGuardTheme.mutedText),
                ],
              ),
            ),
          ),
          const Divider(height: 1, color: FlowGuardTheme.border),
        ],
      ),
    );
  }
}

class _HomeSkeleton extends StatelessWidget {
  const _HomeSkeleton();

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
            children: [
              Container(width: 120, height: 12, color: Colors.white24),
              const SizedBox(height: 20),
              Container(width: 160, height: 38, color: Colors.white24),
              const SizedBox(height: 14),
              Container(width: 240, height: 14, color: Colors.white12),
            ],
          ),
        ),
        const SizedBox(height: 20),
        ...List.generate(
          3,
          (_) => Padding(
            padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 14),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Container(
                          width: 150, height: 14, color: FlowGuardTheme.border),
                      const SizedBox(height: 6),
                      Container(
                          width: 100, height: 11, color: FlowGuardTheme.border),
                    ],
                  ),
                ),
                Container(width: 60, height: 14, color: FlowGuardTheme.border),
              ],
            ),
          ),
        ),
      ],
    );
  }
}

class _CustomerRequestsTab extends StatelessWidget {
  final List<ServiceRequestItem> requests;
  final double? Function(String) priceForTicket;
  final VoidCallback onNewRequest;
  final void Function(ServiceRequestItem) onOpenRequest;

  const _CustomerRequestsTab({
    required this.requests,
    required this.priceForTicket,
    required this.onNewRequest,
    required this.onOpenRequest,
  });

  static String _formatNaira(double amount) {
    final f = NumberFormat("#,##0", "en_NG");
    return "₦${f.format(amount.round())}";
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 14, 20, 12),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              const Text(
                "Jobs",
                style: TextStyle(
                  fontFamily: FlowGuardTheme.displayFont,
                  fontSize: 24,
                  fontWeight: FontWeight.w700,
                  letterSpacing: -0.4,
                  color: FlowGuardTheme.ink,
                ),
              ),
              ElevatedButton.icon(
                onPressed: onNewRequest,
                style: ElevatedButton.styleFrom(
                  minimumSize: const Size(64, 44),
                  padding: const EdgeInsets.symmetric(horizontal: 14),
                ),
                icon: const Icon(Icons.add_rounded, size: 18),
                label: const Text("New"),
              ),
            ],
          ),
        ),
        const Divider(height: 1, color: FlowGuardTheme.border),
        Expanded(
          child: requests.isEmpty
              ? Center(
                  child: Padding(
                    padding: const EdgeInsets.all(24),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const Text(
                          "No jobs yet",
                          style: TextStyle(
                            fontFamily: FlowGuardTheme.displayFont,
                            fontSize: 18,
                            fontWeight: FontWeight.w700,
                            color: FlowGuardTheme.ink,
                          ),
                        ),
                        const SizedBox(height: 6),
                        const Text(
                          "Book a reviewed plumber in Kano with upfront quotation approval.",
                          textAlign: TextAlign.center,
                          style: TextStyle(
                              fontSize: 13.5, color: FlowGuardTheme.mutedText),
                        ),
                        const SizedBox(height: 18),
                        ElevatedButton(
                          onPressed: onNewRequest,
                          child: const Text("Request a plumber"),
                        ),
                      ],
                    ),
                  ),
                )
              : ListView.separated(
                  itemCount: requests.length,
                  separatorBuilder: (_, __) =>
                      const Divider(height: 1, color: FlowGuardTheme.border),
                  itemBuilder: (context, idx) {
                    final req = requests[idx];
                    final meta = StatusBadgeMeta.fromStatus(req.status);
                    final price = priceForTicket(req.ticketNumber);
                    return InkWell(
                      onTap: () => onOpenRequest(req),
                      child: Padding(
                        padding: const EdgeInsets.symmetric(
                            horizontal: 20, vertical: 14),
                        child: Row(
                          children: [
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    req.problemCategory.isNotEmpty
                                        ? req.problemCategory
                                        : req.propertyType,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: const TextStyle(
                                      fontSize: 14.5,
                                      fontWeight: FontWeight.w700,
                                      color: FlowGuardTheme.ink,
                                    ),
                                  ),
                                  const SizedBox(height: 2),
                                  Text(
                                    "${req.addressInKano} · ${req.ticketNumber}",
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
                            Column(
                              crossAxisAlignment: CrossAxisAlignment.end,
                              children: [
                                if (price != null)
                                  Text(
                                    _formatNaira(price),
                                    style: const TextStyle(
                                      fontFamily: FlowGuardTheme.displayFont,
                                      fontSize: 14.5,
                                      fontWeight: FontWeight.w700,
                                      color: FlowGuardTheme.ink,
                                      fontFeatures: [
                                        FontFeature.tabularFigures()
                                      ],
                                    ),
                                  ),
                                Text(
                                  meta.label,
                                  style: const TextStyle(
                                    fontSize: 12,
                                    fontWeight: FontWeight.w600,
                                    color: FlowGuardTheme.mutedText,
                                  ),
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
    );
  }
}
