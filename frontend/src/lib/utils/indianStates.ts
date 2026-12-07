export interface IndianGstStateOption {
  code: string;
  name: string;
}

/**
 * Domestic Indian GST state/UT codes matching backend INDIAN_STATE_CODE_MAP (01-38).
 */
export const INDIAN_GST_STATES: IndianGstStateOption[] = [
  { code: '01', name: 'Jammu & Kashmir' },
  { code: '02', name: 'Himachal Pradesh' },
  { code: '03', name: 'Punjab' },
  { code: '04', name: 'Chandigarh' },
  { code: '05', name: 'Uttarakhand' },
  { code: '06', name: 'Haryana' },
  { code: '07', name: 'Delhi' },
  { code: '08', name: 'Rajasthan' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '10', name: 'Bihar' },
  { code: '11', name: 'Sikkim' },
  { code: '12', name: 'Arunachal Pradesh' },
  { code: '13', name: 'Nagaland' },
  { code: '14', name: 'Manipur' },
  { code: '15', name: 'Mizoram' },
  { code: '16', name: 'Tripura' },
  { code: '17', name: 'Meghalaya' },
  { code: '18', name: 'Assam' },
  { code: '19', name: 'West Bengal' },
  { code: '20', name: 'Jharkhand' },
  { code: '21', name: 'Odisha' },
  { code: '22', name: 'Chhattisgarh' },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '24', name: 'Gujarat' },
  { code: '25', name: 'Daman & Diu' },
  { code: '26', name: 'Dadra & Nagar Haveli and Daman & Diu' },
  { code: '27', name: 'Maharashtra' },
  { code: '28', name: 'Andhra Pradesh (Pre-Reorganization)' },
  { code: '29', name: 'Karnataka' },
  { code: '30', name: 'Goa' },
  { code: '31', name: 'Lakshadweep' },
  { code: '32', name: 'Kerala' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '34', name: 'Puducherry' },
  { code: '35', name: 'Andaman & Nicobar Islands' },
  { code: '36', name: 'Telangana' },
  { code: '37', name: 'Andhra Pradesh' },
  { code: '38', name: 'Ladakh' },
];

const CODE_TO_NAME = new Map<string, string>(INDIAN_GST_STATES.map((s) => [s.code, s.name]));
const NAME_TO_CODE = new Map<string, string>(INDIAN_GST_STATES.map((s) => [s.name.toLowerCase(), s.code]));
NAME_TO_CODE.set('nct of delhi', '07');
NAME_TO_CODE.set('new delhi', '07');
NAME_TO_CODE.set('orissa', '21');
NAME_TO_CODE.set('pondicherry', '34');
NAME_TO_CODE.set('jammu and kashmir', '01');

export function getStateNameByCode(stateCode?: string | null): string | null {
  if (!stateCode) return null;
  return CODE_TO_NAME.get(stateCode.trim()) || null;
}

export function inferStateCode(params: {
  stateCode?: string | null;
  gstin?: string | null;
  stateName?: string | null;
}): string | null {
  if (params.stateCode && CODE_TO_NAME.has(params.stateCode.trim())) {
    return params.stateCode.trim();
  }
  if (params.gstin && params.gstin.trim().length >= 2) {
    const prefix = params.gstin.trim().slice(0, 2);
    if (CODE_TO_NAME.has(prefix)) return prefix;
  }
  if (params.stateName) {
    return NAME_TO_CODE.get(params.stateName.trim().toLowerCase().replace(/\s+/g, ' ')) || null;
  }
  return null;
}
