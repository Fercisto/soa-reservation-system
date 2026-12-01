// What each operation of the usage log means for the people using the system.
const ACTIONS = {
  login: 'Iniciar sesión',
  register: 'Crear cuenta',
  logout: 'Cerrar sesión',
  me: 'Consultar su sesión',
  platformCatalog: 'Ver planes y precios',
  hotels: 'Ver hoteles',
  hotel: 'Ver un hotel',
  registerHotel: 'Registrar un hotel',
  myHotel: 'Ver datos del hotel',
  updateMyHotel: 'Actualizar datos del hotel',
  rooms: 'Ver habitaciones',
  room: 'Ver una habitación',
  availableRooms: 'Buscar habitaciones disponibles',
  createRoom: 'Crear habitación',
  updateRoom: 'Editar habitación',
  updateRoomStatus: 'Cambiar estado de habitación',
  deleteRoom: 'Eliminar habitación',
  reservations: 'Ver reservaciones',
  reservation: 'Ver una reservación',
  createReservation: 'Crear reservación',
  updateReservationDates: 'Cambiar fechas de reservación',
  cancelReservation: 'Cancelar reservación',
  payments: 'Ver pagos',
  payment: 'Ver un pago',
  createPayment: 'Iniciar pago',
  verifyPayment: 'Confirmar pago',
  invoices: 'Ver facturas',
  invoice: 'Ver una factura',
  requestInvoice: 'Emitir factura',
  cancelInvoice: 'Cancelar factura',
  adminSummary: 'Ver resumen del hotel',
  markNotificationAsRead: 'Marcar notificación como leída',
  markAllNotificationsAsRead: 'Marcar notificaciones como leídas',
  billingPayments: 'Ver pagos a la plataforma',
  subscribe: 'Pagar o cambiar de plan',
  buyCredits: 'Comprar créditos',
  verifyBillingPayment: 'Confirmar pago de plan o créditos',
  creditTransactions: 'Ver movimientos de créditos',
  featurePasses: 'Ver pases por tiempo',
  buyPass: 'Comprar pase por tiempo',
  reports: 'Ver reportes',
  generateReport: 'Generar reporte PDF',
  reportPdf: 'Descargar reporte PDF',
  analytics: 'Ver analítica',
  campaigns: 'Ver campañas',
  sendCampaign: 'Enviar campaña',
  menuCategories: 'Ver categorías del menú',
  menuDishes: 'Ver platillos del menú',
  createMenuCategory: 'Crear categoría del menú',
  updateMenuCategory: 'Editar categoría del menú',
  deleteMenuCategory: 'Eliminar categoría del menú',
  createDish: 'Crear platillo',
  updateDish: 'Editar platillo',
  deleteDish: 'Eliminar platillo',
  employees: 'Ver personal',
  employeeRoles: 'Ver puestos',
  employeeShifts: 'Ver turnos',
  createEmployee: 'Registrar empleado',
  updateEmployee: 'Editar empleado',
  deleteEmployee: 'Eliminar empleado',
  // Delivered by the queue consumer.
  ReservationConfirmed: 'Notificar reservación confirmada',
  ReservationCancelled: 'Notificar reservación cancelada',
  InvoiceIssued: 'Notificar factura emitida',
  InvoiceCancelled: 'Notificar factura cancelada',
  GuestCampaign: 'Entregar campaña a huéspedes',
}

export function actionLabel(operation) {
  if (ACTIONS[operation]) {
    return ACTIONS[operation]
  }

  // REST calls of external systems, e.g. "POST /v1/payments".
  const external = operation.match(/^(GET|POST|PUT|PATCH|DELETE) \/v1\/(\w+)/)

  if (external) {
    const verb = { GET: 'Consultar', POST: 'Crear', PUT: 'Actualizar', PATCH: 'Actualizar', DELETE: 'Eliminar' }[external[1]]
    return `${verb} ${external[2] === 'payments' ? 'pago' : external[2] === 'notifications' ? 'notificación' : external[2]} (sistema externo)`
  }

  return operation
}
