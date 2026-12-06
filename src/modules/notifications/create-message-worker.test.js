const container = {
  messageRepository: {},
  consentRepository: {},
  invoiceRepository: {},
  studentRepository: {},
  paymentRepository: {},
};

function loadFactory(provider, metaConfig = {}) {
  jest.resetModules();

  jest.doMock("../../config/env", () => ({
    WHATSAPP_PROVIDER: provider,
    META_PHONE_NUMBER_ID: "test-phone-id",
    META_ACCESS_TOKEN: "test-access-token",
    META_API_VERSION: "v23.0",
    WHATSAPP_RECEIPT_TEMPLATE_NAME: "feeping_receipt",
    WHATSAPP_TEMPLATE_LANGUAGE: "en_IN",
    ...metaConfig,
  }));

  const MessageWorker = jest.fn((config) => ({ config }));

  const MockProvider = jest.fn(() => ({
    type: "mock",
  }));

  const MetaProvider = jest.fn((config) => ({
    type: "meta",
    config,
  }));

  jest.doMock("./message.worker", () => MessageWorker);
  jest.doMock("./providers/mock-whatsapp.provider", () => MockProvider);
  jest.doMock("./providers/meta-whatsapp.provider", () => MetaProvider);

  const createMessageWorker = require("./create-message-worker");

  return {
    createMessageWorker,
    MessageWorker,
    MockProvider,
    MetaProvider,
  };
}

describe("createMessageWorker provider selection", () => {
  afterEach(() => {
    jest.resetModules();
    jest.clearAllMocks();
    jest.dontMock("../../config/env");
    jest.dontMock("./message.worker");
    jest.dontMock("./providers/mock-whatsapp.provider");
    jest.dontMock("./providers/meta-whatsapp.provider");
  });

  test("creates worker with Mock provider when explicitly configured", () => {
    const { createMessageWorker, MessageWorker, MockProvider, MetaProvider } =
      loadFactory("mock");

    const worker = createMessageWorker(container);

    expect(MockProvider).toHaveBeenCalledTimes(1);
    expect(MetaProvider).not.toHaveBeenCalled();

    expect(MessageWorker).toHaveBeenCalledWith(
      expect.objectContaining({
        messageRepository: container.messageRepository,
        whatsappProvider: { type: "mock" },
      }),
    );

    expect(worker.config.whatsappProvider.type).toBe("mock");
  });

  test("creates worker with Meta provider when configured", () => {
    const { createMessageWorker, MessageWorker, MockProvider, MetaProvider } =
      loadFactory("meta");

    const worker = createMessageWorker(container);

    expect(MockProvider).not.toHaveBeenCalled();

    expect(MetaProvider).toHaveBeenCalledWith({
      phoneNumberId: "test-phone-id",
      accessToken: "test-access-token",
      apiVersion: "v23.0",
      templateName: "feeping_receipt",
      templateLanguage: "en_IN",
    });

    expect(MessageWorker).toHaveBeenCalledTimes(1);
    expect(worker.config.whatsappProvider.type).toBe("meta");
  });

  test("rejects worker creation when provider is disabled", () => {
    const { createMessageWorker, MessageWorker, MockProvider, MetaProvider } =
      loadFactory("disabled");

    expect(() => createMessageWorker(container)).toThrow(
      "Cannot create MessageWorker when WHATSAPP_PROVIDER is disabled",
    );

    expect(MessageWorker).not.toHaveBeenCalled();
    expect(MockProvider).not.toHaveBeenCalled();
    expect(MetaProvider).not.toHaveBeenCalled();
  });

  test("rejects disabled mode even when a custom provider is injected", () => {
    const { createMessageWorker, MessageWorker } = loadFactory("disabled");

    expect(() =>
      createMessageWorker(container, {
        whatsappProvider: { sendReceipt: jest.fn() },
      }),
    ).toThrow("Cannot create MessageWorker when WHATSAPP_PROVIDER is disabled");

    expect(MessageWorker).not.toHaveBeenCalled();
  });

  test("rejects an unsupported provider instead of falling back to mock", () => {
    const { createMessageWorker, MessageWorker, MockProvider } =
      loadFactory("unknown");

    expect(() => createMessageWorker(container)).toThrow(
      "Unsupported WHATSAPP_PROVIDER: unknown",
    );

    expect(MessageWorker).not.toHaveBeenCalled();
    expect(MockProvider).not.toHaveBeenCalled();
  });
});
