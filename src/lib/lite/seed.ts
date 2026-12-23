import { LITE_DEFAULT_EXPIRY_WARNING_HOURS, LITE_DEFAULT_PROVISIONAL_TTL_HOURS, LITE_SURGEONS } from "./constants";
import { liteNextWeekStart, liteWeekDates, liteWeekStart } from "./dates";
import { LITE_DEMO_BANNER, type LiteCase, type LiteState } from "./types";

function surgeon(id: string) {
  return LITE_SURGEONS.find((item) => item.id === id) ?? LITE_SURGEONS[0]!;
}

function demoCase(
  partial: Omit<LiteCase, "phoneDemo" | "cancelled" | "censused" | "surgeonName" | "surgeonInitials" | "reservedAt" | "tableReceived" | "expiryWarned" | "requiresRevalidation" | "version" | "specialty" | "authorizationRef" | "authorizationValidUntil" | "authorizedSessions" | "patientsLinked"> & {
    surgeonId: string;
    reservedAt?: string;
    tableReceived?: boolean;
    specialty?: LiteCase["specialty"];
  },
  now: Date,
): LiteCase {
  const owner = surgeon(partial.surgeonId);
  return {
    ...partial,
    surgeonName: owner.name,
    surgeonInitials: owner.initials,
    phoneDemo: "600 000 000",
    cancelled: false,
    censused: partial.ekonStatus === "confirmado_ekon",
    reservedAt: partial.reservedAt ?? new Date(now.getTime() - 6 * 3_600_000).toISOString(),
    tableReceived: partial.tableReceived ?? partial.circuitStep !== "reserva_provisional",
    expiryWarned: false,
    requiresRevalidation: false,
    version: 1,
    specialty: partial.specialty ?? (partial.resourceId === "Q2" ? "oftalmologia" : "general"),
    authorizationRef: partial.authorization === "aprobada" ? `AUTH-DEMO-${partial.demoCode.slice(-3)}` : "",
    authorizationValidUntil: partial.date,
    authorizedSessions: 1,
    patientsLinked: Boolean(partial.demoCode && partial.initials),
  };
}

export function createLiteSeed(now = new Date()): LiteState {
  const current = liteWeekDates(liteWeekStart(now));
  const next = liteWeekDates(liteNextWeekStart(now));
  const mon = current[0]!;
  const tue = current[1]!;
  const wed = current[2]!;
  const nextMon = next[0]!;
  const nextTue = next[1]!;
  const nextWed = next[2]!;
  const nextThu = next[3]!;
  const nextFri = next[4]!;

  const cases: LiteCase[] = [
    demoCase({

      id: "lite-seed-1",
      demoCode: "HC-LITE-DEMO-001",
      initials: "A.B.",
      procedure: "Hernia inguinal demo",
      resourceId: "Q1",
      date: mon,
      shift: "morning",
      startMinute: 0,
      durationMinutes: 70,
      status: "provisional",
      funder: "privado",
      authorization: "pendiente",
      preop: "sin_citar",
      callStatus: "pendiente",
      surgeonId: "lite-cir-norte",
      ekonStatus: "pendiente_documento",
      circuitStep: "financiacion",
    }, now),
    demoCase({

      id: "lite-seed-2",
      demoCode: "HC-LITE-DEMO-002",
      initials: "C.D.",
      procedure: "Colecistectomía demo",
      resourceId: "Q1",
      date: mon,
      shift: "morning",
      startMinute: 80,
      durationMinutes: 90,
      status: "confirmado",
      funder: "mutua",
      authorization: "aprobada",
      preop: "apto",
      callStatus: "confirmada",
      arrivalTime: "09:20",
      surgeonId: "lite-cir-norte",
      ekonStatus: "confirmado_ekon",
      ekonConfirmationRef: "EKON-DEMO-002",
      circuitStep: "listo_cierre",
    }, now),
    demoCase({

      id: "lite-seed-3",
      demoCode: "HC-LITE-DEMO-003",
      initials: "E.F.",
      procedure: "Artroscopia demo",
      resourceId: "Q2",
      date: tue,
      shift: "morning",
      startMinute: 0,
      durationMinutes: 80,
      status: "provisional",
      funder: "mutua",
      authorization: "pendiente",
      preop: "sin_citar",
      callStatus: "pendiente",
      surgeonId: "lite-cir-sur",
      ekonStatus: "pendiente_documento",
      circuitStep: "reserva_provisional",
      reservedAt: new Date(now.getTime() - 40 * 3_600_000).toISOString(),
      tableReceived: false,
    }, now),
    demoCase({

      id: "lite-seed-4",
      demoCode: "HC-LITE-DEMO-004",
      initials: "G.H.",
      procedure: "Prótesis demo",
      resourceId: "Q3",
      date: wed,
      shift: "afternoon",
      startMinute: 0,
      durationMinutes: 120,
      status: "incidencia",
      funder: "aseguradora",
      authorization: "denegada",
      preop: "no_apto",
      callStatus: "no_localizado",
      surgeonId: "lite-cir-sur",
      ekonStatus: "pendiente_documento",
      incidentReason: "Autorización denegada y preoperatorio no apto (demo)",
      circuitStep: "financiacion",
    }, now),
    demoCase({

      id: "lite-seed-5",
      demoCode: "HC-LITE-DEMO-005",
      initials: "I.J.",
      procedure: "Endoscopia digestiva demo",
      resourceId: "Endoscopias",
      date: wed,
      shift: "morning",
      startMinute: 0,
      durationMinutes: 40,
      status: "provisional",
      funder: "aseguradora",
      authorization: "pendiente",
      preop: "citado",
      preopAppointmentAt: `${tue}T09:00:00`,
      callStatus: "pendiente",
      surgeonId: "lite-endoscopista",
      ekonStatus: "pendiente_documento",
      circuitStep: "citacion_preoperatorio",
    }, now),
    demoCase({

      id: "lite-seed-6",
      demoCode: "HC-LITE-DEMO-006",
      initials: "K.L.",
      procedure: "Hallux demo",
      resourceId: "Q2",
      date: nextMon,
      shift: "morning",
      startMinute: 0,
      durationMinutes: 60,
      status: "provisional",
      funder: "privado",
      authorization: "pendiente",
      preop: "sin_citar",
      callStatus: "pendiente",
      surgeonId: "lite-cir-norte",
      ekonStatus: "pendiente_documento",
      circuitStep: "financiacion",
    }, now),
    demoCase({

      id: "lite-seed-7",
      demoCode: "HC-LITE-DEMO-007",
      initials: "M.N.",
      procedure: "Colecistectomía demo",
      resourceId: "Q1",
      date: nextTue,
      shift: "morning",
      startMinute: 0,
      durationMinutes: 90,
      status: "confirmado",
      funder: "mutua",
      authorization: "aprobada",
      preop: "apto",
      callStatus: "pendiente",
      surgeonId: "lite-cir-norte",
      ekonStatus: "documento_enviado_ia_ekon",
      circuitStep: "puente_ekon",
    }, now),
    demoCase({

      id: "lite-seed-8",
      demoCode: "HC-LITE-DEMO-008",
      initials: "O.P.",
      procedure: "Hernia umbilical demo",
      resourceId: "Q3",
      date: nextWed,
      shift: "afternoon",
      startMinute: 30,
      durationMinutes: 70,
      status: "provisional",
      funder: "aseguradora",
      authorization: "aprobada",
      preop: "citado",
      preopAppointmentAt: `${nextMon}T09:00:00`,
      callStatus: "pendiente",
      surgeonId: "lite-cir-sur",
      ekonStatus: "pendiente_documento",
      circuitStep: "citacion_preoperatorio",
    }, now),
    demoCase({

      id: "lite-seed-9",
      demoCode: "HC-LITE-DEMO-009",
      initials: "Q.R.",
      procedure: "Artroscopia de rodilla demo",
      resourceId: "Q2",
      date: nextThu,
      shift: "morning",
      startMinute: 0,
      durationMinutes: 80,
      status: "confirmado",
      funder: "mutua",
      authorization: "aprobada",
      preop: "apto",
      callStatus: "confirmada",
      arrivalTime: "07:45",
      surgeonId: "lite-cir-sur",
      ekonStatus: "confirmado_ekon",
      ekonConfirmationRef: "EKON-DEMO-009",
      circuitStep: "listo_cierre",
    }, now),
    demoCase({

      id: "lite-seed-10",
      demoCode: "HC-LITE-DEMO-010",
      initials: "S.T.",
      procedure: "Endoscopia demo",
      resourceId: "Endoscopias",
      date: nextFri,
      shift: "morning",
      startMinute: 0,
      durationMinutes: 35,
      status: "provisional",
      funder: "privado",
      authorization: "aprobada",
      preop: "apto",
      callStatus: "pendiente",
      surgeonId: "lite-endoscopista",
      ekonStatus: "pendiente_documento",
      circuitStep: "listo_cierre",
    }, now),
  ];

  return {
    version: 2,
    demo: true,
    label: LITE_DEMO_BANNER,
    cases,
    capacity: [
      {
        id: "lite-cap-1",
        date: tue,
        resourceId: "Q3",
        shift: "morning",
        mode: "closed",
        availableMinutes: 0,
        reasonCategory: "falta_anestesista",
        reason: "Falta de anestesista (demo): turno cerrado",
      },
      {
        id: "lite-cap-2",
        date: nextWed,
        resourceId: "Q1",
        shift: "afternoon",
        mode: "limited",
        availableMinutes: 120,
        reasonCategory: "falta_enfermeria",
        reason: "Falta de enfermería (demo): tarde limitada a 120 min",
      },
    ],
    audit: [
      {
        id: "lite-audit-seed-1",
        timestamp: now.toISOString(),
        actorId: "lite-gestor-demo",
        actorName: "Gestor Demo Lite",
        actorRole: "gestor",
        action: "cierre_quirofano",
        entityType: "capacidad",
        entityId: "lite-cap-1",
        previousValue: "abierto",
        newValue: "closed:0:Falta de anestesista (demo): turno cerrado",
        reason: "Falta de anestesista (demo)",
      },
    ],
    requests: [
      {
        id: "lite-req-1",
        surgeonInitials: "C.N.",
        procedure: "Consulta de hueco demo",
        preferredDate: nextThu,
        preferredShift: "afternoon",
        durationMinutes: 60,
        funder: "mutua",
        status: "abierta",
      },
    ],
    shadowProposals: [],
    tableLoaded: false,
    delegationLevel: 1,
    provisionalTtlHours: LITE_DEFAULT_PROVISIONAL_TTL_HOURS,
    expiryWarningHours: LITE_DEFAULT_EXPIRY_WARNING_HOURS,
    demoNowIso: null,
    slotHolds: [],
    ekonOperations: [],
    lastScenarioNotice: "",
    efficiencyOverrides: [],
    closedWeeks: [],
    postCloseRequests: [],
    scheduleVersions: [],
    affectedNotices: [],
    uccConfig: {
      simultaneousSlots: 2,
      sessionMinutes: 30,
      morningStart: "08:00",
      morningEnd: "14:30",
      afternoonStart: "15:00",
      afternoonEnd: "20:00",
    },
    prpSeries: [],
    prpSessions: [],
  };
}

export function liteSeedContainsOnlyDemoCodes(state: LiteState): boolean {
  return state.cases.every((item) => item.demoCode.startsWith("HC-LITE-DEMO-") && item.phoneDemo === "600 000 000");
}
