import { Test, TestingModule } from '@nestjs/testing';
import { LogoutController } from './logout.controller';
import { LogoutService } from './logout.service';
import { AppRegistryService } from '../app-registry/app-registry.service';
import { AppConfig } from '../app-registry/interfaces/app-config.interface';
import type { Request, Response } from 'express';

describe('LogoutController', () => {
  let controller: LogoutController;
  let logoutService: { logout: jest.Mock };
  let appRegistryService: { getApp: jest.Mock };

  const mockAppConfig: AppConfig = {
    appId: 'myss',
    name: 'MySelfServe',
    description: 'Test app',
    integrationMode: 'sidecar',
    enabled: true,
    authMethods: ['bceid-saml'],
    redirectUris: ['https://myss.gov.bc.ca/auth/callback'],
    logoutUris: ['https://myss.gov.bc.ca/logoff.html'],
    tokens: {
      jwtLifetimeSeconds: 900,
      refreshTokenLifetimeSeconds: 3600,
      issueOpaqueToken: true,
    },
  };

  beforeEach(async () => {
    logoutService = {
      logout: jest.fn().mockResolvedValue({
        appId: 'myss',
        authMethod: 'bceid-saml',
      }),
    };

    appRegistryService = {
      getApp: jest.fn().mockReturnValue(mockAppConfig),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [LogoutController],
      providers: [
        { provide: LogoutService, useValue: logoutService },
        { provide: AppRegistryService, useValue: appRegistryService },
      ],
    }).compile();

    controller = module.get<LogoutController>(LogoutController);
  });

  describe('logout (POST)', () => {
    it('should destroy session and redirect to logout URI', async () => {
      const redirect = jest.fn();
      const clearCookie = jest.fn();

      const mockReq = {
        cookies: { auth_token: 'opaque-token-123' },
        headers: { 'user-agent': 'test-agent' },
        socket: { remoteAddress: '10.0.0.1' },
      } as unknown as Request;

      const mockRes = { redirect, clearCookie } as unknown as Response;

      await controller.logout(mockReq, mockRes, {});

      expect(logoutService.logout).toHaveBeenCalledWith(
        'opaque-token-123',
        '10.0.0.1',
        'test-agent',
      );
      expect(clearCookie).toHaveBeenCalledWith('auth_token');
      expect(redirect).toHaveBeenCalledWith(
        'https://myss.gov.bc.ca/logoff.html',
      );
    });

    it('should use token from body when no cookie', async () => {
      const mockReq = {
        cookies: {},
        headers: { 'user-agent': 'test-agent' },
        socket: { remoteAddress: '10.0.0.1' },
      } as unknown as Request;

      const mockRes = {
        redirect: jest.fn(),
        clearCookie: jest.fn(),
      } as unknown as Response;

      await controller.logout(mockReq, mockRes, { token: 'body-token-456' });

      expect(logoutService.logout).toHaveBeenCalledWith(
        'body-token-456',
        '10.0.0.1',
        'test-agent',
      );
    });

    it('should redirect to / if no token provided', async () => {
      const redirect = jest.fn();
      const clearCookie = jest.fn();

      const mockReq = {
        cookies: {},
        headers: {},
        socket: { remoteAddress: '10.0.0.1' },
      } as unknown as Request;

      const mockRes = { redirect, clearCookie } as unknown as Response;

      await controller.logout(mockReq, mockRes, {});

      expect(logoutService.logout).not.toHaveBeenCalled();
      expect(clearCookie).toHaveBeenCalledWith('auth_token');
      expect(redirect).toHaveBeenCalledWith('/');
    });

    it('should redirect to / if logout returns null (session already gone)', async () => {
      logoutService.logout.mockResolvedValue(null);

      const redirect = jest.fn();

      const mockReq = {
        cookies: { auth_token: 'stale-token' },
        headers: { 'user-agent': 'test-agent' },
        socket: { remoteAddress: '10.0.0.1' },
      } as unknown as Request;

      const mockRes = {
        redirect,
        clearCookie: jest.fn(),
      } as unknown as Response;

      await controller.logout(mockReq, mockRes, {});

      expect(redirect).toHaveBeenCalledWith('/');
    });

    it('should redirect to / if app has no logout URIs configured', async () => {
      appRegistryService.getApp.mockReturnValue({
        ...mockAppConfig,
        logoutUris: [],
      });

      const redirect = jest.fn();

      const mockReq = {
        cookies: { auth_token: 'opaque-token-123' },
        headers: { 'user-agent': 'test-agent' },
        socket: { remoteAddress: '10.0.0.1' },
      } as unknown as Request;

      const mockRes = {
        redirect,
        clearCookie: jest.fn(),
      } as unknown as Response;

      await controller.logout(mockReq, mockRes, {});

      expect(redirect).toHaveBeenCalledWith('/');
    });
  });

  describe('sloCallback (GET)', () => {
    it('should redirect to logout URI when app_id is provided', () => {
      const result = controller.sloCallback('myss');

      expect(result).toEqual({
        url: 'https://myss.gov.bc.ca/logoff.html',
        statusCode: 302,
      });
    });

    it('should redirect to / when app_id is not provided', () => {
      const result = controller.sloCallback(undefined as unknown as string);

      expect(result).toEqual({
        url: '/',
        statusCode: 302,
      });
    });

    it('should redirect to / when app is not found', () => {
      appRegistryService.getApp.mockReturnValue(undefined);

      const result = controller.sloCallback('unknown');

      expect(result).toEqual({
        url: '/',
        statusCode: 302,
      });
    });
  });
});
