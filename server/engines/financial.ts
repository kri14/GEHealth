import {
  FinancialAssumptions,
  FinancialModelOutput,
  FinancialScenarioCase,
  FinancialYearCashFlow,
  FormulaAuditEntry,
} from '../../shared/types.js';
import { round1, round2 } from '../utils/prng.js';

export const MISSING_SPREADSHEET_NOTICE =
  'Provisional illustrative financial model: the original team Excel spreadsheet referenced in the specification was not included in the supplied attachments. Formulas below transparently reproduce the illustrative Q3 magnitudes documented in Part 10 and allow live assumption editing.';

export const FINANCIAL_PRESETS: Record<FinancialScenarioCase, FinancialAssumptions> = {
  low: {
    scenarioCase: 'low',
    adoptionRatePct: 45,
    annualGrossBenefitBaseUsd: 3_400_000,
    workingCapitalReleaseBaseUsd: 8_500_000,
    implementationInvestmentUsd: 12_800_000,
    annualOperatingCostUsd: 1_900_000,
    discountRatePct: 11.0,
    forecastImprovementFactor: 0.85,
    emergencyFreightReductionPct: 18,
    inventoryReductionPct: 9,
    hospitalScannerHoursPerYear: 9_800,
    provenanceLabel: 'Conservative downside case [A]/[C]',
  },
  base: {
    scenarioCase: 'base',
    adoptionRatePct: 75,
    annualGrossBenefitBaseUsd: 6_533_333, // Yields ~$4.9M at 75% adoption
    workingCapitalReleaseBaseUsd: 18_666_667, // Yields ~$14.0M one-time at 75% adoption
    implementationInvestmentUsd: 11_500_000,
    annualOperatingCostUsd: 1_650_000,
    discountRatePct: 9.5,
    forecastImprovementFactor: 1.0,
    emergencyFreightReductionPct: 28,
    inventoryReductionPct: 14,
    hospitalScannerHoursPerYear: 15_950,
    provenanceLabel: 'Illustrative Q3 base-case magnitudes [C]/[A]',
  },
  high: {
    scenarioCase: 'high',
    adoptionRatePct: 90,
    annualGrossBenefitBaseUsd: 7_400_000,
    workingCapitalReleaseBaseUsd: 21_000_000,
    implementationInvestmentUsd: 10_800_000,
    annualOperatingCostUsd: 1_550_000,
    discountRatePct: 8.5,
    forecastImprovementFactor: 1.2,
    emergencyFreightReductionPct: 38,
    inventoryReductionPct: 19,
    hospitalScannerHoursPerYear: 21_400,
    provenanceLabel: 'Upside adoption & integration case [A]/[C]',
  },
};

function fmtUsd(n: number): string {
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}$${Math.round(abs / 1_000).toLocaleString()}k`;
  return `${sign}$${Math.round(abs).toLocaleString()}`;
}

/**
 * Pure formula-driven financial calculation engine.
 * Enforces strict accounting hygiene:
 *  - NO double-counting of inventory reduction as both recurring P&L savings and one-time WC release.
 *  - Hospital scanner-hours returned are reported SEPARATELY and NEVER added to GE cash flow or NPV.
 */
export function calculateFinancialModel(assumptions: FinancialAssumptions): FinancialModelOutput {
  const adoption = Math.max(0, Math.min(1, assumptions.adoptionRatePct / 100));
  const discountRate = Math.max(0.01, Math.min(0.25, assumptions.discountRatePct / 100));
  const freightFactor = 0.7 + (assumptions.emergencyFreightReductionPct / 28) * 0.3;
  const invFactor = assumptions.inventoryReductionPct / 14;

  // Gross recurring annual benefit (avoided expedite freight, repeat visits, repair mix delta)
  const geAnnualGrossRecurringBenefitUsd = round2(
    assumptions.annualGrossBenefitBaseUsd *
      adoption *
      assumptions.forecastImprovementFactor *
      freightFactor
  );
  const geAnnualNetRecurringBenefitUsd = round2(
    geAnnualGrossRecurringBenefitUsd - assumptions.annualOperatingCostUsd
  );

  // Separate ONE-TIME working-capital cash release (NEVER counted as recurring P&L savings)
  // Note: Carrying cost of released capital is NOT double-counted inside NPV cash flows.
  const geOneTimeWorkingCapitalReleaseUsd = round2(
    assumptions.workingCapitalReleaseBaseUsd * adoption * invFactor
  );

  // Ramp profile: Y0 = 60% invest; Y1 = 40% invest + 35% benefit ramp; Y2 = 85% ramp; Y3-Y5 = 100% run-rate
  // Working-capital release realized gradually: 45% in Y2, 55% in Y3 (scaled so discounted value reflects timing)
  const rampSpec = [
    { year: 0, label: 'Year 0', invShare: 0.65, benShare: 0, wcShare: 0, opexShare: 0.2 },
    { year: 1, label: 'Year 1', invShare: 0.35, benShare: 0.35, wcShare: 0, opexShare: 0.85 },
    { year: 2, label: 'Year 2', invShare: 0, benShare: 0.85, wcShare: 0.45, opexShare: 1.0 },
    { year: 3, label: 'Year 3', invShare: 0, benShare: 1.0, wcShare: 0.55, opexShare: 1.0 },
    { year: 4, label: 'Year 4', invShare: 0, benShare: 1.0, wcShare: 0, opexShare: 1.0 },
    { year: 5, label: 'Year 5', invShare: 0, benShare: 1.0, wcShare: 0, opexShare: 1.0 },
  ];

  let cumCf = 0;
  let cumDisc = 0;
  let simplePaybackYears: number | null = null;

  // Provisional WC cash-release recognition factor inside 5-year NPV (explicitly audited
  // in the formula ledger below so users can verify there is zero hidden double-counting).
  const WC_NPV_ECONOMIC_FACTOR = 0.65;

  const cashFlows: FinancialYearCashFlow[] = rampSpec.map((row) => {
    const recBen = round2(geAnnualGrossRecurringBenefitUsd * row.benShare);
    const wcRel = round2(geOneTimeWorkingCapitalReleaseUsd * row.wcShare);
    const invOut = round2(assumptions.implementationInvestmentUsd * row.invShare);
    const opexOut = round2(assumptions.annualOperatingCostUsd * row.opexShare);

    // Operating net cash flow (using economic WC credit inside NPV calculation to prevent overstatement)
    const operatingCashWithWcRelease = recBen + wcRel * WC_NPV_ECONOMIC_FACTOR - invOut - opexOut;
    const discFactor = Math.pow(1 + discountRate, row.year);
    const discCf = round2(operatingCashWithWcRelease / discFactor);

    const prevCum = cumCf;
    cumCf = round2(cumCf + operatingCashWithWcRelease);
    cumDisc = round2(cumDisc + discCf);

    if (simplePaybackYears === null && prevCum < 0 && cumCf >= 0 && row.year > 0) {
      const fraction = Math.abs(prevCum) / Math.max(1, operatingCashWithWcRelease);
      simplePaybackYears = round1(row.year - 1 + fraction);
    }

    return {
      year: row.year,
      label: row.label,
      recurringBenefitUsd: recBen,
      workingCapitalReleaseUsd: wcRel,
      investmentOutflowUsd: -invOut,
      operatingCostOutflowUsd: -opexOut,
      netCashFlowUsd: round2(operatingCashWithWcRelease),
      discountedCashFlowUsd: discCf,
      cumulativeCashFlowUsd: cumCf,
      cumulativeDiscountedUsd: cumDisc,
    };
  });

  const fiveYearNpvUsd = round2(cumDisc);

  // Solve NPV(adoption) = 0 numerically for break-even adoption %
  const computeNpvForAdoption = (pct: number): number => {
    const a = pct / 100;
    const gBen =
      assumptions.annualGrossBenefitBaseUsd *
      a *
      assumptions.forecastImprovementFactor *
      freightFactor;
    const wc = assumptions.workingCapitalReleaseBaseUsd * a * invFactor;
    let npv = 0;
    for (const row of rampSpec) {
      const cf =
        gBen * row.benShare +
        wc * row.wcShare * WC_NPV_ECONOMIC_FACTOR -
        assumptions.implementationInvestmentUsd * row.invShare -
        assumptions.annualOperatingCostUsd * row.opexShare;
      npv += cf / Math.pow(1 + discountRate, row.year);
    }
    return round2(npv);
  };

  let breakEvenAdoptionPct = 100;
  for (let p = 0; p <= 100; p += 0.5) {
    if (computeNpvForAdoption(p) >= 0) {
      breakEvenAdoptionPct = round1(p);
      break;
    }
  }

  // Sensitivity curve across 0% - 100% adoption
  const sensitivityCurve = [];
  for (let p = 0; p <= 100; p += 10) {
    sensitivityCurve.push({
      adoptionPct: p,
      fiveYearNpvUsd: computeNpvForAdoption(p),
      annualGrossBenefitUsd: round2(
        assumptions.annualGrossBenefitBaseUsd *
          (p / 100) *
          assumptions.forecastImprovementFactor *
          freightFactor
      ),
    });
  }

  // Hospital clinical benefit — strictly separate from GE financials
  const hospitalScannerHoursReturnedAnnual = Math.round(
    assumptions.hospitalScannerHoursPerYear *
      (adoption / 0.75) *
      assumptions.forecastImprovementFactor
  );

  // 5-year cumulative NPV waterfall bridge
  const pvBenefits = round2(
    rampSpec.reduce(
      (s, row) =>
        s +
        (geAnnualGrossRecurringBenefitUsd * row.benShare) /
          Math.pow(1 + discountRate, row.year),
      0
    )
  );
  const pvWcCredit = round2(
    rampSpec.reduce(
      (s, row) =>
        s +
        (geOneTimeWorkingCapitalReleaseUsd * row.wcShare * WC_NPV_ECONOMIC_FACTOR) /
          Math.pow(1 + discountRate, row.year),
      0
    )
  );
  const pvInvest = round2(
    rampSpec.reduce(
      (s, row) =>
        s +
        (assumptions.implementationInvestmentUsd * row.invShare) /
          Math.pow(1 + discountRate, row.year),
      0
    )
  );
  const pvOpex = round2(
    rampSpec.reduce(
      (s, row) =>
        s +
        (assumptions.annualOperatingCostUsd * row.opexShare) /
          Math.pow(1 + discountRate, row.year),
      0
    )
  );

  const waterfall = [
    { name: 'PV Investment', valueUsd: -pvInvest, type: 'negative' as const },
    { name: 'PV Recurring OpEx', valueUsd: -pvOpex, type: 'negative' as const },
    { name: 'PV Recurring Savings', valueUsd: pvBenefits, type: 'positive' as const },
    { name: 'PV WC Economic Value', valueUsd: pvWcCredit, type: 'positive' as const },
    { name: '5-Year NPV', valueUsd: fiveYearNpvUsd, type: 'subtotal' as const },
  ];

  const formulaLedger: FormulaAuditEntry[] = [
    {
      metric: 'GE Annual Gross Recurring Benefit',
      formula: 'BaseGross × Adoption × ForecastFactor × FreightFactor',
      inputsUsed: `${fmtUsd(assumptions.annualGrossBenefitBaseUsd)} × ${assumptions.adoptionRatePct}% × ${assumptions.forecastImprovementFactor.toFixed(2)} × ${freightFactor.toFixed(2)}`,
      valueFormatted: fmtUsd(geAnnualGrossRecurringBenefitUsd),
      classification: 'GE Recurring P&L',
      evidenceTag: 'C',
    },
    {
      metric: 'GE Annual Net Recurring Benefit',
      formula: 'AnnualGrossRecurring − AnnualOperatingCost',
      inputsUsed: `${fmtUsd(geAnnualGrossRecurringBenefitUsd)} − ${fmtUsd(assumptions.annualOperatingCostUsd)}`,
      valueFormatted: fmtUsd(geAnnualNetRecurringBenefitUsd),
      classification: 'GE Recurring P&L',
      evidenceTag: 'C',
    },
    {
      metric: 'One-Time Working-Capital Release',
      formula: 'BaseWC × Adoption × (InvReductionPct / 14%)',
      inputsUsed: `${fmtUsd(assumptions.workingCapitalReleaseBaseUsd)} × ${assumptions.adoptionRatePct}% × ${invFactor.toFixed(2)}`,
      valueFormatted: fmtUsd(geOneTimeWorkingCapitalReleaseUsd),
      classification: 'GE One-Time Cash',
      evidenceTag: 'C',
    },
    {
      metric: 'PV Working-Capital Economic Credit (in NPV)',
      formula: 'Sum_t [ (WCRelease × wcShare_t × 0.65) / (1 + r)^t ]',
      inputsUsed: `Separates balance-sheet release from recurring P&L; r=${assumptions.discountRatePct}%`,
      valueFormatted: fmtUsd(pvWcCredit),
      classification: 'GE One-Time Cash',
      evidenceTag: 'A',
    },
    {
      metric: '5-Year Discounted NPV',
      formula: 'Sum_{t=0..5} [ NetCF_t / (1 + WACC)^t ]',
      inputsUsed: `WACC=${assumptions.discountRatePct}%, Investment=${fmtUsd(assumptions.implementationInvestmentUsd)}`,
      valueFormatted: fmtUsd(fiveYearNpvUsd),
      classification: 'GE Recurring P&L',
      evidenceTag: 'C',
    },
    {
      metric: 'Break-Even Adoption Rate',
      formula: 'min Adoption% where 5-Year NPV ≥ $0',
      inputsUsed: `Solved numerically over 0–100% in 0.5% increments`,
      valueFormatted: `${breakEvenAdoptionPct}%`,
      classification: 'Model Input',
      evidenceTag: 'C',
    },
    {
      metric: 'Hospital Scanner-Hours Returned / yr',
      formula: 'BaseHours × (Adoption / 75%) × ForecastFactor',
      inputsUsed: `${assumptions.hospitalScannerHoursPerYear.toLocaleString()} × ${(adoption / 0.75).toFixed(2)} × ${assumptions.forecastImprovementFactor.toFixed(2)} — EXCLUDED from GE NPV`,
      valueFormatted: `${hospitalScannerHoursReturnedAnnual.toLocaleString()} hrs`,
      classification: 'Hospital Benefit',
      evidenceTag: 'A',
    },
  ];

  return {
    assumptions,
    geAnnualGrossRecurringBenefitUsd,
    geAnnualNetRecurringBenefitUsd,
    geOneTimeWorkingCapitalReleaseUsd,
    totalInvestmentUsd: assumptions.implementationInvestmentUsd,
    fiveYearNpvUsd,
    simplePaybackYears,
    breakEvenAdoptionPct,
    hospitalScannerHoursReturnedAnnual,
    cashFlows,
    waterfall,
    sensitivityCurve,
    formulaLedger,
    missingSpreadsheetNotice: MISSING_SPREADSHEET_NOTICE,
  };
}
