import "package:flutter/material.dart";
import "package:flutter/services.dart";
import "package:intl/intl.dart";
import "package:flowguard_plumbing/models/flowguard_models.dart";
import "package:flowguard_plumbing/theme/app_theme.dart";

String formatQuoteApprovalLabel(String status) {
  switch (status) {
    case "approved":
      return "Approved";
    case "rejected":
      return "Declined";
    default:
      return "Pending";
  }
}

bool isPaymentConfirmedStatus(String? status) {
  final s = (status ?? "").toLowerCase().trim();
  return s == "verified" || s == "confirmed" || s == "paid";
}

String formatPaymentStatusLabel(String? status) {
  final s = (status ?? "").toLowerCase().trim();
  if (isPaymentConfirmedStatus(s)) return "Paid";
  if (s == "rejected" || s == "declined") return "Declined";
  if (s == "submitted") return "Submitted";
  return "Pending";
}

String _formatDisplayDate(String? raw) {
  if (raw == null || raw.trim().isEmpty) {
    return DateFormat("d MMM yyyy, HH:mm").format(DateTime.now());
  }
  final parsed = DateTime.tryParse(raw);
  if (parsed == null) return raw;
  return DateFormat("d MMM yyyy, HH:mm").format(parsed.toLocal());
}

// ---------------------------------------------------------------------------
// Shared building blocks — these mirror the website's QuotationPreviewModal and
// payment receipt so the app and the web look exactly the same.
// ---------------------------------------------------------------------------

const Color _slate50 = Color(0xFFF8FAFC);
const Color _slate100 = Color(0xFFF1F5F9);
const Color _amber50 = Color(0xFFFFFBEB);
const Color _ink = Color(0xFF0B1F3A);

class _QuoteRow {
  final String label;
  final int qty;
  final double unit;
  final double amount;
  final bool tinted;
  const _QuoteRow(this.label, this.qty, this.unit, this.amount,
      {this.tinted = false});
}

Widget _sheetHandle() => Center(
      child: Container(
        width: 40,
        height: 4,
        margin: const EdgeInsets.only(bottom: 10),
        decoration: BoxDecoration(
          color: Colors.white38,
          borderRadius: BorderRadius.circular(99),
        ),
      ),
    );

/// Navy action bar (web: "Top Action Bar").
Widget _navyBar({
  required String title,
  required String subtitle,
  required VoidCallback onCopy,
  required String copyLabel,
  required VoidCallback onClose,
}) {
  return Container(
    color: _ink,
    padding: const EdgeInsets.fromLTRB(18, 10, 12, 12),
    child: Column(
      children: [
        _sheetHandle(),
        Row(
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    title,
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 14,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    subtitle,
                    style: const TextStyle(
                      color: Color(0xFFCBD5E1),
                      fontSize: 11,
                    ),
                  ),
                ],
              ),
            ),
            TextButton.icon(
              onPressed: onCopy,
              style: TextButton.styleFrom(
                backgroundColor: FlowGuardTheme.gold,
                foregroundColor: FlowGuardTheme.navyDark,
                padding: const EdgeInsets.symmetric(horizontal: 12),
                minimumSize: const Size(0, 36),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(10),
                ),
              ),
              icon: const Icon(Icons.copy_rounded, size: 15),
              label: Text(
                copyLabel,
                maxLines: 1,
                style: const TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w800,
                ),
              ),
            ),
            const SizedBox(width: 8),
            InkWell(
              onTap: onClose,
              borderRadius: BorderRadius.circular(10),
              child: Container(
                width: 36,
                height: 36,
                decoration: BoxDecoration(
                  color: Colors.white.withValues(alpha: 0.10),
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(
                    color: Colors.white.withValues(alpha: 0.15),
                  ),
                ),
                child: const Icon(Icons.close_rounded,
                    size: 18, color: Colors.white),
              ),
            ),
          ],
        ),
      ],
    ),
  );
}

Widget _letterhead({
  required String docLabel,
  required String ticketNumber,
  required String badgeText,
  required Color badgeBg,
  required Color badgeFg,
}) {
  return Container(
    padding: const EdgeInsets.only(bottom: 14),
    decoration: const BoxDecoration(
      border: Border(bottom: BorderSide(color: _ink, width: 2)),
    ),
    child: Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        Expanded(
          child: Row(
            children: [
              Container(
                width: 44,
                height: 44,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  border: Border.all(color: FlowGuardTheme.gold, width: 2),
                ),
                child: ClipOval(
                  child: Image.asset(
                    "assets/images/flowguard-icon.jpg",
                    fit: BoxFit.cover,
                  ),
                ),
              ),
              const SizedBox(width: 10),
              const Flexible(
                child: Text(
                  "FlowGuard Plumbing",
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w800,
                    color: _ink,
                  ),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(width: 8),
        Column(
          crossAxisAlignment: CrossAxisAlignment.end,
          children: [
            Text(
              docLabel,
              style: const TextStyle(
                fontSize: 10,
                fontWeight: FontWeight.w800,
                letterSpacing: 0.8,
                color: Color(0xFF94A3B8),
              ),
            ),
            Text(
              "#$ticketNumber",
              style: const TextStyle(
                fontFamily: "monospace",
                fontSize: 13,
                fontWeight: FontWeight.w800,
                color: _ink,
              ),
            ),
            const SizedBox(height: 4),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 2),
              decoration: BoxDecoration(
                color: badgeBg,
                borderRadius: BorderRadius.circular(999),
              ),
              child: Text(
                badgeText,
                style: TextStyle(
                  fontSize: 11,
                  fontWeight: FontWeight.w700,
                  color: badgeFg,
                ),
              ),
            ),
          ],
        ),
      ],
    ),
  );
}

Widget _infoLabel(String t, {TextAlign align = TextAlign.left}) => Text(
      t.toUpperCase(),
      textAlign: align,
      style: const TextStyle(
        fontSize: 10,
        fontWeight: FontWeight.w800,
        letterSpacing: 0.6,
        color: Color(0xFF94A3B8),
      ),
    );

/// Rounded slate card: Customer (left) | Service & Technician (right).
Widget _infoCard({
  required String customerName,
  required String customerPhone,
  required String address,
  required String service,
  required String technician,
  required String dateLine,
}) {
  final left = Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      _infoLabel("Customer"),
      const SizedBox(height: 4),
      Text(
        customerName.isNotEmpty ? customerName : "Valued Customer",
        style: const TextStyle(
          fontSize: 13.5,
          fontWeight: FontWeight.w800,
          color: _ink,
        ),
      ),
      if (customerPhone.isNotEmpty)
        Text(customerPhone,
            style: const TextStyle(fontSize: 12, color: Color(0xFF475569))),
      if (address.isNotEmpty)
        Text(address,
            style: const TextStyle(fontSize: 12, color: Color(0xFF475569))),
    ],
  );
  final right = Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      _infoLabel("Service & Technician"),
      const SizedBox(height: 4),
      Text(
        service.isNotEmpty ? service : "Plumbing Service",
        style: const TextStyle(
          fontSize: 13.5,
          fontWeight: FontWeight.w800,
          color: _ink,
        ),
      ),
      if (technician.isNotEmpty)
        Text("Plumber: $technician",
            style: const TextStyle(fontSize: 12, color: Color(0xFF475569))),
      Text(dateLine,
          style: const TextStyle(fontSize: 11, color: Color(0xFF64748B))),
    ],
  );
  return Container(
    width: double.infinity,
    margin: const EdgeInsets.only(top: 14),
    padding: const EdgeInsets.all(14),
    decoration: BoxDecoration(
      color: _slate50,
      borderRadius: BorderRadius.circular(12),
      border: Border.all(color: FlowGuardTheme.border),
    ),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [left, const SizedBox(height: 12), right],
    ),
  );
}

Widget _tableHeadCell(String t,
    {TextAlign align = TextAlign.left, double? width, int flex = 0}) {
  final child = Text(
    t,
    textAlign: align,
    maxLines: 1,
    overflow: TextOverflow.ellipsis,
    style: const TextStyle(
      color: Colors.white,
      fontSize: 11,
      fontWeight: FontWeight.w800,
    ),
  );
  return flex > 0
      ? Expanded(flex: flex, child: child)
      : SizedBox(width: width, child: child);
}

Widget _tableCell(String t,
    {TextAlign align = TextAlign.left,
    double? width,
    int flex = 0,
    bool bold = false,
    Color color = const Color(0xFF475569)}) {
  final child = Text(
    t,
    textAlign: align,
    style: TextStyle(
      fontSize: 11.5,
      fontWeight: bold ? FontWeight.w800 : FontWeight.w500,
      color: color,
    ),
  );
  return flex > 0
      ? Expanded(flex: flex, child: child)
      : SizedBox(width: width, child: child);
}

/// Item table — navy head, tinted extra rows, amber total footer (same as web).
Widget _quoteTable({
  required List<_QuoteRow> rows,
  required String totalLabel,
  required String totalValue,
  required NumberFormat naira,
}) {
  const qtyW = 30.0;
  const unitW = 70.0;
  const amtW = 76.0;
  return Container(
    margin: const EdgeInsets.only(top: 16),
    decoration: BoxDecoration(
      borderRadius: BorderRadius.circular(12),
      border: Border.all(color: FlowGuardTheme.border),
    ),
    child: ClipRRect(
      borderRadius: BorderRadius.circular(11),
      child: Column(
        children: [
          Container(
            color: _ink,
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 10),
            child: Row(
              children: [
                _tableHeadCell("Item / Description", flex: 1),
                _tableHeadCell("Qty", width: qtyW, align: TextAlign.center),
                _tableHeadCell("Unit Price", width: unitW, align: TextAlign.right),
                _tableHeadCell("Amount", width: amtW, align: TextAlign.right),
              ],
            ),
          ),
          for (final r in rows)
            Container(
              decoration: BoxDecoration(
                color: r.tinted ? _slate50 : Colors.white,
                border: const Border(top: BorderSide(color: _slate100)),
              ),
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 10),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  _tableCell(r.label,
                      flex: 1,
                      bold: r.tinted,
                      color: r.tinted ? _ink : const Color(0xFF1E293B)),
                  _tableCell("${r.qty}", width: qtyW, align: TextAlign.center),
                  _tableCell(naira.format(r.unit),
                      width: unitW, align: TextAlign.right),
                  _tableCell(naira.format(r.amount),
                      width: amtW,
                      align: TextAlign.right,
                      bold: true,
                      color: _ink),
                ],
              ),
            ),
          Container(
            decoration: const BoxDecoration(
              color: _amber50,
              border: Border(top: BorderSide(color: _ink, width: 2)),
            ),
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 12),
            child: Row(
              children: [
                Expanded(
                  child: Text(
                    totalLabel,
                    textAlign: TextAlign.right,
                    style: const TextStyle(
                      fontSize: 12.5,
                      fontWeight: FontWeight.w800,
                      color: _ink,
                    ),
                  ),
                ),
                const SizedBox(width: 10),
                Text(
                  totalValue,
                  style: const TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w900,
                    color: _ink,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    ),
  );
}

Widget _notesBox(String title, String body) => Container(
      width: double.infinity,
      margin: const EdgeInsets.only(top: 14),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: _slate50,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: FlowGuardTheme.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(title,
              style: const TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w800,
                color: _ink,
              )),
          const SizedBox(height: 4),
          Text(body,
              style: const TextStyle(fontSize: 12, color: Color(0xFF334155))),
        ],
      ),
    );

Widget _sheetFooter(String text) => Container(
      width: double.infinity,
      margin: const EdgeInsets.only(top: 22),
      padding: const EdgeInsets.only(top: 12),
      decoration: const BoxDecoration(
        border: Border(top: BorderSide(color: FlowGuardTheme.border)),
      ),
      child: Text(
        text,
        textAlign: TextAlign.center,
        style: const TextStyle(fontSize: 11, color: Color(0xFF94A3B8)),
      ),
    );

Future<void> _showSheet(BuildContext context, Widget Function(BuildContext) b) {
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    backgroundColor: Colors.white,
    constraints: BoxConstraints(
      maxHeight: MediaQuery.of(context).size.height * 0.94,
    ),
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(22)),
    ),
    clipBehavior: Clip.antiAlias,
    builder: b,
  );
}

void showFullQuotationSheet({
  required BuildContext context,
  required ServiceRequestItem request,
  required QuotationData quote,
  NumberFormat? formatter,
}) {
  final naira = formatter ??
      NumberFormat.currency(locale: "en_NG", symbol: "₦", decimalDigits: 0);
  final statusLabel = formatQuoteApprovalLabel(quote.approvalStatus);
  final isApproved = quote.approvalStatus == "approved";
  final isDeclined = quote.approvalStatus == "rejected";
  final dateStr = _formatDisplayDate(quote.createdAt);
  final service = request.problemCategory.isNotEmpty
      ? request.problemCategory
      : request.propertyType;

  final rows = <_QuoteRow>[
    if (quote.items.isNotEmpty)
      for (final it in quote.items)
        _QuoteRow(it.name, it.quantity < 1 ? 1 : it.quantity, it.unitPrice,
            (it.quantity < 1 ? 1 : it.quantity) * it.unitPrice)
    else if (quote.materialsCost > 0)
      _QuoteRow("Materials & Plumbing Supplies", 1, quote.materialsCost,
          quote.materialsCost),
    _QuoteRow("Labour / Workmanship", 1, quote.labourCharge,
        quote.labourCharge,
        tinted: true),
    if (quote.transportCharge > 0)
      _QuoteRow("Transport / Logistics", 1, quote.transportCharge,
          quote.transportCharge,
          tinted: true),
    if (quote.otherCharges > 0)
      _QuoteRow("Other Charges", 1, quote.otherCharges, quote.otherCharges,
          tinted: true),
  ];

  final copyLines = <String>[
    "FLOWGUARD PLUMBING — QUOTATION",
    "Ticket: #${request.ticketNumber} • Rev #${quote.revisionNumber}",
    "Date: $dateStr",
    if ((request.customerName ?? "").isNotEmpty)
      "Customer: ${request.customerName}${(request.customerPhone ?? "").isNotEmpty ? " (${request.customerPhone})" : ""}",
    if (request.addressInKano.isNotEmpty) "Address: ${request.addressInKano}",
    "Service: $service",
    if ((request.assignedTechnician ?? "").isNotEmpty)
      "Plumber: ${request.assignedTechnician}",
    "Status: $statusLabel",
    "---",
    for (final r in rows)
      "${r.label} (${r.qty} x ${naira.format(r.unit)}) = ${naira.format(r.amount)}",
    if (quote.notes != null && quote.notes!.trim().isNotEmpty) ...[
      "---",
      "Notes: ${quote.notes!.trim()}",
    ],
    "---",
    "Total Quotation Amount: ${naira.format(quote.totalAmount)}",
  ];

  _showSheet(context, (ctx) {
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _navyBar(
          title: "Itemised Quotation",
          subtitle: "${request.ticketNumber} • Rev #${quote.revisionNumber}",
          copyLabel: "Copy",
          onCopy: () {
            Clipboard.setData(ClipboardData(text: copyLines.join("\n")));
            ScaffoldMessenger.of(context).showSnackBar(
              const SnackBar(content: Text("Quotation copied to clipboard.")),
            );
          },
          onClose: () => Navigator.of(ctx).pop(),
        ),
        Flexible(
          child: SingleChildScrollView(
            padding: EdgeInsets.fromLTRB(
              16,
              16,
              16,
              20 + MediaQuery.of(ctx).padding.bottom,
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                _letterhead(
                  docLabel: "QUOTATION",
                  ticketNumber: request.ticketNumber,
                  badgeText: statusLabel,
                  badgeBg: isApproved
                      ? const Color(0xFFD1FAE5)
                      : isDeclined
                          ? const Color(0xFFFEE2E2)
                          : const Color(0xFFFEF3C7),
                  badgeFg: isApproved
                      ? const Color(0xFF065F46)
                      : isDeclined
                          ? const Color(0xFFB91C1C)
                          : const Color(0xFF92400E),
                ),
                _infoCard(
                  customerName: request.customerName ?? "",
                  customerPhone: request.customerPhone ?? "",
                  address: request.addressInKano,
                  service: service,
                  technician: request.assignedTechnician ?? "",
                  dateLine: "$dateStr • Rev #${quote.revisionNumber}",
                ),
                _quoteTable(
                  rows: rows,
                  totalLabel: "Total Quotation Amount",
                  totalValue: naira.format(quote.totalAmount),
                  naira: naira,
                ),
                if (quote.notes != null && quote.notes!.trim().isNotEmpty)
                  _notesBox("Work Scope & Notes", quote.notes!.trim()),
                _sheetFooter(
                  "FlowGuard Plumbing Enterprises • Generated for Ticket ${request.ticketNumber}",
                ),
              ],
            ),
          ),
        ),
      ],
    );
  });
}

Widget _receiptLine(String label, String value, {bool last = false}) {
  return Container(
    padding: const EdgeInsets.symmetric(vertical: 11),
    decoration: BoxDecoration(
      border: last
          ? null
          : const Border(bottom: BorderSide(color: _slate100)),
    ),
    child: Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        Text(label,
            style: const TextStyle(fontSize: 12, color: Color(0xFF64748B))),
        const SizedBox(width: 12),
        Flexible(
          child: Text(
            value,
            textAlign: TextAlign.right,
            style: const TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w700,
              color: _ink,
            ),
          ),
        ),
      ],
    ),
  );
}

void showOfficialReceiptSheet({
  required BuildContext context,
  required String ticketNumber,
  required String customerName,
  required String customerPhone,
  required String address,
  required String serviceLabel,
  String? technicianName,
  String? paymentStatus,
  String? paymentMethod,
  String? paymentDate,
  QuotationData? quote,
  double? fallbackTotalPayment,
  double? fallbackLabourPortion,
  double? fallbackMaterialsPortion,
  NumberFormat? formatter,
}) {
  if (!isPaymentConfirmedStatus(paymentStatus)) return;
  final naira = formatter ??
      NumberFormat.currency(locale: "en_NG", symbol: "₦", decimalDigits: 0);
  final dateStr = _formatDisplayDate(paymentDate);
  final methodLabel =
      (paymentMethod ?? "Bank Transfer").replaceAll("_", " ").trim();
  // The receipt shows what was actually PAID (same as the website), never the
  // full quote total when only part of it has been paid.
  final totalPaid = fallbackTotalPayment ?? quote?.totalAmount ?? 0;
  final labourPaid = fallbackLabourPortion ?? quote?.labourCharge ?? 0;
  final materialsPaid = fallbackMaterialsPortion ?? quote?.materialsCost ?? 0;

  final receiptCopy = <String>[
    "FLOWGUARD PLUMBING — OFFICIAL RECEIPT",
    "Ticket: #$ticketNumber",
    if (customerName.isNotEmpty)
      "Paid By: $customerName${customerPhone.isNotEmpty ? " ($customerPhone)" : ""}",
    if (address.isNotEmpty) "Address: $address",
    "Service: $serviceLabel",
    "Method: $methodLabel",
    "Date: $dateStr",
    if ((technicianName ?? "").isNotEmpty) "Technician: $technicianName",
    "Status: Paid (Confirmed by FlowGuard)",
    "---",
    "Labour Portion = ${naira.format(labourPaid)}",
    "Materials Portion = ${naira.format(materialsPaid)}",
    "---",
    "Total Paid: ${naira.format(totalPaid)}",
  ];

  _showSheet(context, (ctx) {
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 14, 12, 10),
          child: Column(
            children: [
              Center(
                child: Container(
                  width: 40,
                  height: 4,
                  margin: const EdgeInsets.only(bottom: 10),
                  decoration: BoxDecoration(
                    color: FlowGuardTheme.border,
                    borderRadius: BorderRadius.circular(99),
                  ),
                ),
              ),
              Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          ticketNumber,
                          style: const TextStyle(
                            fontFamily: "monospace",
                            fontSize: 12,
                            fontWeight: FontWeight.w800,
                            color: _ink,
                          ),
                        ),
                        const Text(
                          "Payment Receipt",
                          style: TextStyle(
                            fontSize: 16,
                            fontWeight: FontWeight.w800,
                            color: _ink,
                          ),
                        ),
                      ],
                    ),
                  ),
                  InkWell(
                    onTap: () => Navigator.of(ctx).pop(),
                    borderRadius: BorderRadius.circular(10),
                    child: Container(
                      width: 36,
                      height: 36,
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(10),
                        border: Border.all(color: FlowGuardTheme.border),
                      ),
                      child: const Icon(Icons.close_rounded,
                          size: 18, color: Color(0xFF64748B)),
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
        const Divider(height: 1, color: FlowGuardTheme.border),
        Flexible(
          child: SingleChildScrollView(
            padding: EdgeInsets.fromLTRB(
              20,
              16,
              20,
              20 + MediaQuery.of(ctx).padding.bottom,
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Container(
                  padding: const EdgeInsets.all(14),
                  decoration: BoxDecoration(
                    color: _slate50,
                    borderRadius: BorderRadius.circular(14),
                  ),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Text(
                            "TOTAL PAID",
                            style: TextStyle(
                              fontSize: 11,
                              fontWeight: FontWeight.w700,
                              letterSpacing: 0.6,
                              color: Color(0xFF64748B),
                            ),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            naira.format(totalPaid),
                            style: const TextStyle(
                              fontSize: 22,
                              fontWeight: FontWeight.w900,
                              color: _ink,
                            ),
                          ),
                        ],
                      ),
                      Container(
                        padding: const EdgeInsets.symmetric(
                            horizontal: 12, vertical: 5),
                        decoration: BoxDecoration(
                          color: const Color(0xFFD1FAE5),
                          borderRadius: BorderRadius.circular(999),
                        ),
                        child: const Text(
                          "Paid",
                          style: TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w800,
                            color: Color(0xFF065F46),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 12),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 14),
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(color: FlowGuardTheme.border),
                  ),
                  child: Column(
                    children: [
                      _receiptLine("Labour Portion", naira.format(labourPaid)),
                      _receiptLine(
                          "Materials Portion", naira.format(materialsPaid)),
                      _receiptLine("Date", dateStr),
                      _receiptLine("Method", methodLabel),
                      if (serviceLabel.isNotEmpty)
                        _receiptLine("Service", serviceLabel,
                            last: (technicianName ?? "").isEmpty),
                      if ((technicianName ?? "").isNotEmpty)
                        _receiptLine("Technician", technicianName!,
                            last: true),
                    ],
                  ),
                ),
                const SizedBox(height: 16),
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: () {
                          Clipboard.setData(
                            ClipboardData(text: receiptCopy.join("\n")),
                          );
                          ScaffoldMessenger.of(context).showSnackBar(
                            const SnackBar(
                              content: Text(
                                "Receipt copied — ready to print or share.",
                              ),
                            ),
                          );
                        },
                        style: OutlinedButton.styleFrom(
                          minimumSize: const Size(0, 46),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(12),
                          ),
                        ),
                        icon: const Icon(Icons.copy_rounded, size: 16),
                        label: const Text("Copy Receipt",
                            maxLines: 1, softWrap: false),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: ElevatedButton(
                        onPressed: () => Navigator.of(ctx).pop(),
                        style: ElevatedButton.styleFrom(
                          backgroundColor: _ink,
                          foregroundColor: Colors.white,
                          minimumSize: const Size(0, 46),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(12),
                          ),
                        ),
                        child: const Text("Close",
                            maxLines: 1, softWrap: false),
                      ),
                    ),
                  ],
                ),
                _sheetFooter(
                  "Confirmed by FlowGuard Plumbing • Ticket $ticketNumber",
                ),
              ],
            ),
          ),
        ),
      ],
    );
  });
}
