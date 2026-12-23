import { invokeFunction } from './functions';

export async function registerUser(
  email: string,
  password: string,
  nomeCompleto: string,
  nomeFantasia: string,
  cnpj: string,
  isca: string // campo escondido: vazio para gente, preenchido por robô
) {
  return invokeFunction('register-user', {
    email,
    password,
    nome_completo: nomeCompleto,
    nome_fantasia: nomeFantasia,
    cnpj,
    assunto: isca,
  });
}
